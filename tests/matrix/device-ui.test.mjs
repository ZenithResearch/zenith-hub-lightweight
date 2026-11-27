import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
test('incoming verification identifies the exact device and does not enable sharing for an unverified peer',async t=>{
 const directory=path.resolve('.native-sources');await fs.mkdir(directory,{recursive:true});const file=path.join(directory,'device-ui-'+process.pid+'.mjs');t.after(()=>fs.rm(file,{force:true}));
 const source=await fs.readFile('src/vendor/zenith-ui/MatrixChat/MatrixDevices.tsx','utf8');
 await fs.writeFile(file,ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText);
 const {MatrixDevices}=await import(pathToFileURL(file).href),device={userId:'@owner:fixture.invalid',deviceId:'PEER',ed25519:'exact-ed',curve25519:'exact-curve',verified:false,crossSigned:false,deleted:false};
 const render=extra=>renderToStaticMarkup(React.createElement(MatrixDevices,{model:{supported:true,deviceId:'HUB',devices:[device],flows:[],requests:[],...extra},onAction(){}}));
 const incoming=render({flows:[{flowId:'flow',device,state:'requested',weStarted:false}]});
 assert.match(incoming,/@owner:fixture.invalid/);assert.match(incoming,/PEER/);assert.match(incoming,/exact-ed/);assert.match(incoming,/exact-curve/);assert.match(incoming,/>Accept</);assert.match(incoming,/>Decline</);assert.match(incoming,/data-hermes-context="exclude"/);assert.doesNotMatch(incoming,/Device verified\./);
 const request=render({requests:[{id:'request',device,roomId:'!r:fixture.invalid',state:'requested',expires:Date.now()+1000,canShare:false}]});assert.match(request,/<button[^>]*disabled=""[^>]*>Share room keys/);
 const waiting=render({flows:[{flowId:'flow',device,state:'awaiting-peer',weStarted:false}]});assert.match(waiting,/Waiting for confirmation/);assert.doesNotMatch(waiting,/Device verified\./);
});
