#!/usr/bin/env python3
"""Explicit, project-local native candidate build. Never reads live Matrix state."""
from pathlib import Path
import hashlib, json, shutil, subprocess, tarfile, urllib.request, io, tomllib, platform
def require(condition,message):
    if not condition:raise RuntimeError(message)
root=Path(__file__).resolve().parent.parent
spec=json.loads((root/'native/matrix-verification/source.json').read_text())
require(platform.system()=='Darwin','candidate qualification currently supports macOS only')
require(shutil.disk_usage(root).free >= 4*1024**3,'at least 4 GiB free space required for native build')
base=root/'.native-sources/matrix-crypto-verification'
if not base.exists():
    subprocess.run(['git','clone','--no-checkout',spec['binding']['repository'],str(base)],check=True)
subprocess.run(['git','-C',str(base),'cat-file','-e',spec['binding']['commit']+'^{commit}'],check=True)
require(not subprocess.check_output(['git','-C',str(base),'status','--porcelain']).strip(),'native source checkout has ongoing changes')
subprocess.run(['git','-C',str(base),'checkout','--detach',spec['binding']['commit']],check=True)
subprocess.run(['cargo','fetch','--locked'],cwd=base,check=True)
build=root/'.native-sources/matrix-verification-build'
build.mkdir(parents=True,exist_ok=True)
def write_changed(file,data):
    file.parent.mkdir(parents=True,exist_ok=True)
    if not file.exists() or file.read_bytes()!=data:file.write_bytes(data)
archive=subprocess.check_output(['git','-C',str(base),'archive',spec['binding']['commit']])
with tarfile.open(fileobj=io.BytesIO(archive)) as t:
    for member in t.getmembers():
        if not member.isfile():continue
        data=t.extractfile(member).read()
        if member.name=='src/machine.rs':data+=b'\ninclude!("../hub_extension.rs");\n'
        if member.name=='Cargo.toml':data+=('\n[patch.crates-io]\nmatrix-sdk-crypto = { path = "matrix-sdk-crypto-'+spec['crypto']['version']+'" }\n').encode()
        if member.name!='Cargo.lock' or not (build/'Cargo.lock').exists():write_changed(build/member.name,data)
version=spec['crypto']['version']
url='https://static.crates.io/crates/matrix-sdk-crypto/matrix-sdk-crypto-'+version+'.crate'
blob=urllib.request.urlopen(url,timeout=60).read()
require(hashlib.sha256(blob).hexdigest()==spec['crypto']['sha256'],'crypto source checksum changed')
with tarfile.open(fileobj=io.BytesIO(blob)) as t:
    original={member.name:t.extractfile(member).read() for member in t.getmembers() if member.isfile()}
    for name,data in original.items():
        if not name.endswith(('/src/verification/mod.rs','/src/machine/mod.rs')):write_changed(build/name,data)
crypto=build/('matrix-sdk-crypto-'+version)
# These narrow policy changes intentionally disable private-secret exchange in
# this Hub build. Cryptographic protocol and storage code remain upstream-owned.
p=crypto/'src/verification/mod.rs';s=original['matrix-sdk-crypto-'+version+'/src/verification/mod.rs'].decode();needle='if should_request_secrets {'
require(s.count(needle)==1,'upstream policy patch no longer matches');s=s.replace(needle,'if false && should_request_secrets { // Hub: room keys only; no account-secret requests.')
write_changed(p,s.encode())
p=crypto/'src/machine/mod.rs';s=original['matrix-sdk-crypto-'+version+'/src/machine/mod.rs'].decode()
start=s.index('            AnyDecryptedOlmEvent::SecretSend(e) => {')
end=s.index('            AnyDecryptedOlmEvent::Dummy',start)
s=s[:start]+'            AnyDecryptedOlmEvent::SecretSend(_) => {} // Hub: never import account secrets.\n'+s[end:]
needle='SecretRequest(e) => self.inner.key_request_machine.receive_incoming_secret_request(e),'
require(s.count(needle)==1,'upstream policy patch no longer matches');s=s.replace(needle,'SecretRequest(_) => {} // Hub: never send account secrets.')
write_changed(p,s.encode())
write_changed(build/'hub_extension.rs',(root/'native/matrix-verification/extension.rs').read_bytes())
locked=subprocess.check_output(['git','-C',str(base),'show',spec['binding']['commit']+':Cargo.lock']).decode()
parts=locked.split('[[package]]')
for i,part in enumerate(parts):
    if '\nname = "matrix-sdk-crypto"\n' in part:
        parts[i]='\n'.join(line for line in part.split('\n') if not line.startswith(('source = ', 'checksum = ')))
write_changed(build/'Cargo.lock','[[package]]'.join(parts).encode())
original_lock=tomllib.loads(subprocess.check_output(['git','-C',str(base),'show',spec['binding']['commit']+':Cargo.lock']).decode())
actual_lock=tomllib.loads((build/'Cargo.lock').read_text())
def dependencies(lock):return {(p['name'],p['version']):(p.get('source'),p.get('checksum')) for p in lock['package'] if p['name']!='matrix-sdk-crypto'}
require(dependencies(original_lock)==dependencies(actual_lock),'dependency versions changed; review instead of upgrading implicitly')
subprocess.run(['cargo','build','--offline','--locked','-j','2'],cwd=build,check=True)
lib=build/'target/debug/libmatrix_sdk_crypto_nodejs.dylib'
require(lib.is_file(),'native output missing')
out=build/'hub-matrix-crypto.node';shutil.copyfile(lib,out)
inputs={name:hashlib.sha256((root/name).read_bytes()).hexdigest() for name in ['native/matrix-verification/extension.rs','scripts/build-matrix-verification.py']}
manifest={'inputs':inputs,'schema':'zenith.matrix-verification-candidate.v1','source':spec,'file':str(out),'size':out.stat().st_size,'sha256':hashlib.sha256(out.read_bytes()).hexdigest()}
(build/'candidate.json').write_text(json.dumps(manifest,indent=2)+'\n')
print('Built isolated candidate:',build/'candidate.json')
