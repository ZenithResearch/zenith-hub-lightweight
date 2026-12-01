import path from 'node:path';
import {readFileSync} from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {reject} from '../objects/registry.mjs';
const schema=JSON.parse(readFileSync(path.resolve('profiles/request-intake/intake.schema.json'),'utf8'));
const ajv=addFormats(new Ajv2020({strict:true}));ajv.addSchema(schema);
const validators={receiver:ajv.compile({$ref:schema.$id+'#/$defs/Receiver'}),receipt:ajv.compile({$ref:schema.$id+'#/$defs/Receipt'})};
export function validateIntake(kind,value){if(!validators[kind](value))reject('invalid_intake_'+kind,503);return value;}
