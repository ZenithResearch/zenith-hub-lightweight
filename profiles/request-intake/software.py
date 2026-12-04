"""Service-only installation owner. No services, Runtime or Frank are started."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import uuid
import venv
import zipfile

HERE = Path(__file__).resolve().parent
MAC = HERE.parent / "process-macos"
sys.path.insert(0, str(MAC))
import installer_bundle as installer
sys.path.insert(0, str(HERE.parent / "process-example"))
import existing

def read(path):
    return json.loads(path.read_text())

def save(path, value):
    temp = path.with_name(path.name + ".pending-" + uuid.uuid4().hex)
    with temp.open("x") as stream:
        json.dump(value, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, path)

def inventory(root):
    sites = list((root / "venv/lib").glob("python*/site-packages"))
    if len(sites) != 1:
        raise ValueError("Ambiguous Service package directory")
    result = {}
    for file in sites[0].rglob("*"):
        if file.is_symlink():
            raise ValueError("Unsafe Service package link")
        if file.is_file() and file.suffix != ".pyc":
            if file.suffix == ".pth" or file.name in {"sitecustomize.py", "usercustomize.py"}:
                raise ValueError("Executable package configuration is not allowed")
            result[str(file.relative_to(sites[0]))] = installer.digest(file)
    return result

def inspect_owned(root):
    installer.private_directory(root)
    receipt = read(root / "installed.json")
    python = root / "venv/bin/python"
    if (receipt["root"] != str(root) or receipt["pythonSha256"] != installer.digest(python.resolve())
            or receipt["inventory"] != inventory(root)
            or receipt["bundleSha256"] != installer.descriptor(MAC / "installer.v1.json")["bundleSha256"]
            or "include-system-site-packages = false" not in (root / "venv/pyvenv.cfg").read_text()):
        raise ValueError("Service installation changed; inspect it before reuse")
    bundle = Path(receipt["bundle"])
    installer.validate_bundle(bundle, installer.descriptor(MAC / "installer.v1.json"), MAC / "process_mac.py")
    sites = list((root / "venv/lib").glob("python*/site-packages"))
    contract = read(HERE.parent / "setup/component-contracts.json")["components"]["service-management"]
    for name in contract["artifacts"][0]["files"]:
        with zipfile.ZipFile(bundle / "wheels" / name) as wheel:
            for member in wheel.namelist():
                if member.endswith("/") or ".data/" in member or member.endswith(".dist-info/RECORD"):
                    continue
                if (sites[0] / member).read_bytes() != wheel.read(member):
                    raise ValueError("Installed Service closure differs from pinned wheel payload")
    return receipt

def owner_module():
    spec=importlib.util.spec_from_file_location('hub_receiver_owner_binding',HERE/'owner_binding.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module


def inspect_current(selected):
    binding=owner_module();binding.descriptor(selected)
    spec=importlib.util.spec_from_file_location('hub_case_reader_setup',HERE.parent/'cases/setup.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    verified=module.software_inspect({'selection':selected['selection'],'bridge':str(HERE.parent/'cases/bridge.py')})
    if verified['software']['python']!=selected['python']:raise ValueError('receiver_software_changed')
    return selected


def inspect_registry(root,selected=None):
    module=owner_module();value,checksum=module.registry(root);expected=module.template(value,checksum)
    if selected is not None and selected!=expected:raise ValueError('receiver_owner_registry_changed')
    # The same installed wheel owner authenticates this selection; a registry
    # label cannot replace receipt/package bytes or current dataset identity.
    spec=importlib.util.spec_from_file_location('hub_case_reader_setup',HERE.parent/'cases/setup.py')
    helper=importlib.util.module_from_spec(spec);spec.loader.exec_module(helper)
    verified=helper.software_inspect({'selection':value['softwareSelection'],'bridge':str(HERE.parent/'cases/bridge.py')})
    if verified['software']['python']!=expected['python']:raise ValueError('receiver_software_changed')
    observed=subprocess.run([expected['python'],'-I','-B',str(HERE.parent/'cases/setup.py'),'identity-read'],input=json.dumps({'database':str(root/'service.sqlite'),'semanticRoot':value['semanticRoot']}).encode(),capture_output=True,check=True,timeout=30)
    current=json.loads(observed.stdout)
    if current.get('metadata')!=value['metadata'] or current.get('semanticRoot')!=value['semanticRoot']:raise ValueError('receiver_owner_binding_changed')
    return expected,value


def bind_receiver(root,request):
    if (root/'receiver-cutover-pending.json').exists() or (root/'receiver-cutover-pending.json').is_symlink():raise ValueError('receiver_cutover_recovery_required')
    module=owner_module();module.need(module.closed(request,'software binding'))
    software,context=inspect_registry(root,request['software']);body=request['binding'];module.need(isinstance(body,dict))
    id=body.get('receiverId');module.need(isinstance(id,str) and __import__('re').fullmatch('[a-f0-9]{20}',id))
    key=module.private(root/'receiver.key',128);module.need(__import__('re').fullmatch(b'[a-f0-9]{64}',key))
    admission=body.get('admission',{});alias=admission.get('storeId');module.need(alias in context['retainedAliases'] and admission.get('policyId') in ('receiver-policy.json','policies/'+id+'.json'))
    expected={'schema':module.SCHEMA,'id':body.get('id'),'receiverId':id,'admission':{'namespace':id,'subject':'hub-matrix-'+id,'storeId':alias,'keyId':module.sha(key),'policyId':admission['policyId'],'requestIriBase':'urn:zenith:hub:receiver:'+id+':requests:'},'database':str(root/'service.sqlite'),'metadata':context['metadata'],'semanticRoot':context['semanticRoot'],'softwareSelection':context['softwareSelection'],'adapter':context['adapter']}
    module.need(body==expected and isinstance(body['id'],str) and __import__('re').fullmatch('[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}',body['id']))
    payload={'database':body['database'],'metadata':body['metadata'],'namespaceId':id,'requestPrefix':'matrix-'+id+'-','requestIriBase':admission['requestIriBase'],'caseIriBase':alias+':cases:'}
    subprocess.run([software['python'],'-I','-B',str(HERE.parent/'cases/setup.py'),'namespace-register'],input=json.dumps(payload).encode(),capture_output=True,check=True,timeout=30)
    directory=root/'owner-bindings';directory.mkdir(mode=0o700,exist_ok=True)
    info=directory.lstat();module.need(directory.resolve()==directory and info.st_uid==os.getuid() and not info.st_mode&0o077)
    path=directory/(body['id']+'.json');raw=(module.canonical(body)+'\n').encode()
    try:
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
        with os.fdopen(fd,'wb') as stream:stream.write(raw);stream.flush();os.fsync(stream.fileno())
    except FileExistsError:module.need(module.private(path)==raw)
    inspect_registry(root,software)
    return {'schema':module.SOFTWARE,'root':software['root'],'python':software['python'],'selection':software['selection'],'ownerBinding':{'id':body['id'],'sha256':module.sha(raw)}}


def review(root,selected=None):
    if selected is not None and selected.get('schema')=='zenith.hub-service-software.v2':
        inspect_current(selected)
        binding=owner_module().load(root,selected['ownerBinding'])
        observed=subprocess.run([selected['python'],'-I','-B',str(HERE.parent/'cases/setup.py'),'identity-read'],input=json.dumps({'database':binding['database'],'semanticRoot':binding['semanticRoot']}).encode(),capture_output=True,check=True,timeout=30)
        current=json.loads(observed.stdout)
        if current.get('metadata')!=binding['metadata'] or current.get('semanticRoot')!=binding['semanticRoot']:raise ValueError('receiver_owner_binding_changed')
        return {'reuse':True,'software':selected,'destination':str(root),'downloadBytes':0,'requiredFreeBytes':0,'source':'Reviewed pinned CaseReader installation'}
    if (root/'owner-registry.json').exists() or (root/'owner-registry.json').is_symlink():
        selected,context=inspect_registry(root,selected if selected is not None and selected.get('schema')==owner_module().TEMPLATE else None)
        return {'reuse':True,'software':selected,'destination':str(root),'downloadBytes':0,'requiredFreeBytes':0,'source':'Reviewed current owner software registry'}
    database=root/'service.sqlite'
    if database.exists() or database.is_symlink():
        import stat
        info=database.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_nlink!=1 or info.st_mode&0o077:raise ValueError('unsafe_receiver_store')
        import sqlite3
        db=sqlite3.connect(database.as_uri()+'?mode=ro',uri=True)
        try:
            if db.execute('PRAGMA user_version').fetchone()[0]>=4:raise ValueError('receiver_owner_cutover_required')
        finally:db.close()

    discovered = existing.discover()
    if discovered["errors"]:
        raise ValueError("Existing software inspection is unknown; no duplicate installed: " + discovered["errors"][0]["error"])
    if len(discovered["candidates"]) > 1:
        raise ValueError("Multiple verified Process installs; select ZENITH_PROCESS_EXISTING_ROOTS before proceeding")
    if discovered["candidates"]:
        software = discovered["candidates"][0]
        return {"reuse":True, "software":software, "destination":str(root), "downloadBytes":0,
                "requiredFreeBytes":0, "source":"Verified existing Service Management installation"}
    owned = root / "software"
    if owned.exists():
        receipt = inspect_owned(owned)
        return {"reuse":True, "software":receipt, "destination":str(root), "downloadBytes":0,
                "requiredFreeBytes":0, "source":"Hub-owned Service-only installation"}
    if sys.version_info[:2] != (3,12):
        raise ValueError("Select Python 3.12 with ZENITH_SETUP_PYTHON")
    import platform
    if sys.platform != "darwin" or platform.machine() != "arm64":
        raise ValueError("Managed Service installation currently supports macOS Apple silicon; no unsupported build installed")
    descriptor = installer.descriptor(MAC / "installer.v1.json")
    return {"reuse":False, "destination":str(root), "downloadBytes":descriptor["archiveBytes"],
            "requiredFreeBytes":256*1024**2, "source":descriptor["url"],
            "archiveSha256":descriptor["archiveSha256"], "bundleSha256":descriptor["bundleSha256"],
            "components":["service-management"], "runtime":"Python 3.12"}

def install(root, plan):
    current = review(root,plan.get("software")) if plan.get("software",{}).get("schema") in {"zenith.hub-service-software.v2","zenith.hub-owner-service-software.v1"} else review(root)
    if current != plan:
        raise ValueError("Software review changed; prepare a new review")
    if plan["reuse"]:
        return plan["software"]
    if shutil.disk_usage(root).free < plan["requiredFreeBytes"]:
        raise ValueError("At least 256 MiB free space is required for Service-only installation")
    offline = os.environ.get("ZENITH_PROCESS_BUNDLE")
    descriptor = installer.descriptor(MAC / "installer.v1.json")
    bundle = Path(offline).resolve() if offline else installer.ensure(MAC / "installer.v1.json", root / "installer-cache")
    installer.validate_bundle(bundle, descriptor, MAC / "process_mac.py")
    target = root / "software"
    # An interrupted install is retained for diagnosis, never silently overwritten.
    target.mkdir(mode=0o700)
    venv.EnvBuilder(with_pip=True).create(target / "venv")
    contract = read(HERE.parent / "setup/component-contracts.json")["components"]["service-management"]
    names = contract["artifacts"][0]["files"]
    manifest = read(bundle / "bundle.json")["files"]
    wheels = []
    for name in names:
        relative = "wheels/" + name
        if installer.digest(bundle / relative) != manifest[relative]:
            raise ValueError("Service wheel checksum changed")
        wheels.append(str(bundle / relative))
    python = target / "venv/bin/python"
    subprocess.run([str(python), "-I", "-B", "-m", "pip", "install", "--no-index", "--no-deps", *wheels],
                   check=True, capture_output=True, timeout=180)
    receipt = {"schema":"zenith.hub-service-software.v1", "root":str(target), "python":str(python),
               "pythonSha256":installer.digest(python.resolve()), "bundleSha256":descriptor["bundleSha256"], "bundle":str(bundle),
               "inventory":inventory(target)}
    save(target / "installed.json", receipt)
    return receipt

def main():
    os.umask(0o077)
    root = Path(sys.argv[1]).absolute()
    operation = sys.argv[2]
    installer.private_directory(root)
    if operation == "review":
        selected=json.load(sys.stdin) if len(sys.argv)>3 and sys.argv[3]=="--existing" else None
        value = review(root,selected)
    elif operation == "install":
        value = install(root, json.load(sys.stdin))
    elif operation == "bind-receiver":
        value=bind_receiver(root,json.load(sys.stdin))
    elif operation == "inspect":
        selected = json.load(sys.stdin)
        value = inspect_current(selected) if selected.get("schema")=="zenith.hub-service-software.v2" else inspect_owned(Path(selected["root"])) if selected.get("schema") == "zenith.hub-service-software.v1" else existing.inspect(selected["root"])
        if value != selected:
            raise ValueError("Selected Service software changed")
    else:
        raise ValueError("Unknown software operation")
    print(json.dumps(value))

if __name__ == "__main__":
    try:main()
    except Exception as error:
        import re
        code=getattr(error,'code',None)
        if not isinstance(code,str) or not re.fullmatch('[a-z][a-z0-9_]{0,119}',code):
            message=str(error)
            code=message if isinstance(error,ValueError) and re.fullmatch('[a-z][a-z0-9_]{0,119}',message) else 'service_software_unavailable'
        print(json.dumps({'error':code}));sys.exit(1)
