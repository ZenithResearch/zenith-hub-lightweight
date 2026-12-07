import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {registerHooks} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {configurationOverview} from '../../src/lib/hub/configuration-view.mjs';
registerHooks({load(url,context,next){
 if(url.startsWith('file:')&&url.endsWith('.css'))return {format:'module',source:'export {};',shortCircuit:true};
 if(url.startsWith('file:')&&/\.[cm]?tsx?$/.test(new URL(url).pathname)&&!url.includes('/node_modules/'))return {format:'module',source:ts.transpileModule(fs.readFileSync(fileURLToPath(url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,shortCircuit:true};
 return next(url,context);
}});
const {ConfigurationOverview}=await import('../../src/vendor/zenith-ui/YourHub/ConfigurationOverview.tsx');
const now=Date.parse('2030-01-01T12:00:00Z');
const snapshot={catalog:[{id:'process-runtime',label:'Process Runtime',description:'Execution coordinator'}],resources:[{key:'runtime:one',instanceId:'one',componentId:'process-runtime',label:'Owner Runtime',mode:'connect',enabled:true,configured:true,observedAt:new Date(now).toISOString(),observation:{reachable:true,applicationReady:true}}],installedSoftware:[{key:'copy:a',copyId:'a',componentId:'process-runtime',label:'Runtime copy',version:'1'}]};
const apps=configurationOverview(snapshot,now,'execute-work');
const noAction=()=>assert.fail('Rendering must not dispatch any action');
const render=(selectedKey,extra={})=>renderToStaticMarkup(React.createElement(ConfigurationOverview,{apps,selectedKey,onSelect:noAction,onRefresh:noAction,onChoose:noAction,onTaskChange:noAction,onCheckAction:noAction,...extra}));
test('a removed identity cannot silently retarget the inspector or render another identity’s action',()=>{
 const html=render('removed');
 assert.match(html,/Selection unavailable/);assert.doesNotMatch(html,/aria-label="Selected app checks"/);
 assert.doesNotMatch(html,/class="zn-configuration__primary"/);
 assert.match(html,/Owner Runtime|1 saved/);
});
test('a selected inspected copy cannot inherit a saved connection’s setup, health or use',()=>{
 const html=render('copy:a'),selected=html.match(/<tr class="is-selected">([\s\S]*?)<\/tr>/)?.[1];
 assert.ok(selected);assert.match(selected,/<td>No instance implied<\/td>/);
 assert.match(selected,/<td>Not qualified<\/td>/);assert.match(selected,/<td>Software only<\/td>/);
 assert.doesNotMatch(selected,/<td>Saved<\/td>|<td>Runtime ready<\/td>|<td>Live<\/td>/);
});
test('an active review locks task, app and check selection while retaining evidence and controls',()=>{
 const html=render('runtime:one',{flowContent:React.createElement('p',null,'Exact retained review')});
 const checkBlock=html.match(/aria-label="Setup checks">([\s\S]*?)<\/div>/)?.[1];
 assert.ok(checkBlock);assert.equal((checkBlock.match(/disabled=""/g)||[]).length,4);
 assert.match(html,/<select[^>]*disabled=""/);assert.match(html,/Exact retained review/);
 assert.match(html,/Evidence &amp; dependencies/);assert.match(html,/Runtime readiness/);
});
test('a background refresh keeps retained app, task and evidence selection usable',()=>{
 const html=render('runtime:one',{refreshing:true,busy:true});
 assert.doesNotMatch(html,/<select[^>]*disabled/);
 const checks=html.match(/aria-label="Setup checks">([\s\S]*?)<\/div>/)?.[1];assert.ok(checks);assert.doesNotMatch(checks,/disabled/);
 assert.match(html,/<button[^>]*aria-label="Refresh apps and services"[^>]*disabled/);
 const locked=render('runtime:one',{selectionLocked:true});assert.match(locked,/<select[^>]*disabled/);
});
