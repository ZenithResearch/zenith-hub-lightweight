"""Private receiver binding parser. No installation, migration or automatic adoption."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat

SCHEMA='zenith.hub-receiver-owner-binding.v1'
SOFTWARE='zenith.hub-service-software.v2'
PROOF='zenith.hub-receiver-proof.v2'
HERE=Path(__file__).resolve().parent


def need(value):
    if not value:raise ValueError('receiver_owner_binding_invalid')


def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def closed(value,keys):return type(value) is dict and set(value)==set(keys.split())
def digest(value):return isinstance(value,str) and re.fullmatch('[a-f0-9]{64}',value) is not None

def decode(raw):
    def pairs(items):
        result={}
        for key,value in items:need(key not in result);result[key]=value
        return result
    return json.loads(raw,object_pairs_hook=pairs,parse_constant=lambda _:need(False))


def private(path,limit=4*1024**2):
    path=Path(path);need(path.is_absolute() and path.resolve()==path)
    for parent in path.parents:
        st=parent.lstat();need(stat.S_ISDIR(st.st_mode) and not stat.S_ISLNK(st.st_mode))
    st=path.parent.lstat();need(st.st_uid==os.getuid() and not st.st_mode&0o077)
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        before=os.fstat(fd);need(stat.S_ISREG(before.st_mode) and before.st_uid==os.getuid() and not before.st_mode&0o077 and before.st_nlink==1 and before.st_size<=limit)
        with os.fdopen(os.dup(fd),'rb') as f:raw=f.read(limit+1)
        after=os.fstat(fd);named=path.lstat();facts=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
        need(len(raw)<=limit and facts(before)==facts(after)==facts(named));return raw
    finally:os.close(fd)


def adapter_hashes():
    result={}
    for name,key in [('bridge.py','bridgeSha256'),('owner_binding.py','bindingModuleSha256'),('software.py','softwareModuleSha256')]:
        path=HERE/name;need(path.resolve()==path and not path.is_symlink());result[key]=sha(path.read_bytes())
    return result


def selection(value):
    need(closed(value,'kind root receiptSha256 packageSha256') and value['kind']=='case_reader' and digest(value['receiptSha256']) and digest(value['packageSha256']))
    root=Path(value['root']);need(root.is_absolute() and root.resolve()==root)
    return value


def descriptor(value):
    need(closed(value,'schema root python selection ownerBinding') and value['schema']==SOFTWARE)
    selected=selection(value['selection']);need(value['root']==selected['root'] and value['python']==str(Path(value['root'])/'venv/bin/python'))
    pointer=value['ownerBinding'];need(closed(pointer,'id sha256') and re.fullmatch('[a-f0-9-]{36}',pointer['id']) and digest(pointer['sha256']))
    return value


def load(root,pointer):
    need(closed(pointer,'id sha256') and isinstance(pointer['id'],str) and re.fullmatch('[a-f0-9-]{36}',pointer['id']) and digest(pointer['sha256']))
    raw=private(Path(root)/'owner-bindings'/(pointer['id']+'.json'));need(sha(raw)==pointer['sha256']);value=decode(raw)
    need(closed(value,'schema id receiverId admission database metadata semanticRoot softwareSelection adapter') and value['schema']==SCHEMA and value['id']==pointer['id'])
    need(re.fullmatch('[a-f0-9]{20}',value['receiverId']) and value['database']==str(Path(root)/'service.sqlite'))
    need(value['adapter']==adapter_hashes());selection(value['softwareSelection'])
    a=value['admission'];need(closed(a,'namespace subject storeId keyId policyId requestIriBase') and a['namespace']==value['receiverId'] and a['subject']=='hub-matrix-'+value['receiverId'] and a['requestIriBase']=='urn:zenith:hub:receiver:'+value['receiverId']+':requests:' and digest(a['keyId']) and a['policyId'] in ('receiver-policy.json','policies/'+value['receiverId']+'.json') and isinstance(a['storeId'],str) and a['storeId'].startswith('urn:zenith:hub:service-store:'))
    need(value['semanticRoot'] is None or isinstance(value['semanticRoot'],str) and Path(value['semanticRoot']).is_absolute() and Path(value['semanticRoot']).resolve()==Path(value['semanticRoot']))
    return value

REGISTRY='zenith.hub-receiver-owner-registry.v1'
TEMPLATE='zenith.hub-owner-service-software.v1'


def registry(root):
    raw=private(Path(root)/'owner-registry.json');value=decode(raw)
    need(closed(value,'schema cutoverId metadata semanticRoot softwareSelection software storeAlias retainedAliases adapter') and value['schema']==REGISTRY and value['adapter']==adapter_hashes())
    selection(value['softwareSelection']);need(closed(value['software'],'root python') and value['software']['root']==value['softwareSelection']['root'] and value['software']['python']==str(Path(value['software']['root'])/'venv/bin/python'))
    need(isinstance(value['retainedAliases'],list) and value['retainedAliases']==sorted(set(value['retainedAliases'])) and value['storeAlias'] in value['retainedAliases'] and all(isinstance(a,str) and re.fullmatch('urn:zenith:hub:service-store:[a-f0-9]{64}',a) for a in value['retainedAliases']))
    return value,sha(raw)


def template(value,checksum):
    return {'schema':TEMPLATE,**value['software'],'selection':value['softwareSelection'],'ownerRegistry':{'sha256':checksum}}
