import "reflect-metadata";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as sharpModule from "sharp";
const sharp = sharpModule as unknown as typeof import("sharp").default;
import { WordImagesService } from "../src/words/word-images.service";
import { WordImageStore } from "../src/words/word-image-store";
import { WordAccessService } from "../src/words/word-access.service";
import { wordImageFingerprint } from "../src/words/image-import-guard";
import { auditActor } from "../src/audit/audit-context";
import { makeWordsDatabase, admin, userA } from "./support/words-database";

describe("Create-only image inventory guards", () => {
 let fixture: ReturnType<typeof makeWordsDatabase>, root: string, store: WordImageStore, access: WordAccessService, service: WordImagesService;
 let rows: Map<string, any>, file: { buffer: Buffer; size: number; mimetype: string }, fingerprint: string;
 beforeEach(async () => {
  process.env.WORD_IMAGES_ENABLED="true";fixture=makeWordsDatabase();fixture.seedWord('noun');
  fixture.translations.set('ru',{id:'ru',wordId:'noun',language:'ru',text:'стол'});
  rows=new Map();const db=Object.assign(fixture.db,{$queryRaw:jest.fn(async()=>[{ready:true}]),wordImage:{findUnique:async({where}:any)=>rows.get(where.wordId)||null,upsert:async({where,create}:any)=>{if(rows.has(where.wordId))throw Error('must never replace');rows.set(where.wordId,create);return create;}}});
  root=await fs.mkdtemp(path.join(os.tmpdir(),'wk-pilot-guard-'));store=new WordImageStore();Object.defineProperty(store,'root',{value:root});
  access=new WordAccessService(db as any);service=new WordImagesService(db as any,access,store);
  const buffer=await sharp({create:{width:80,height:80,channels:3,background:'#eed1aa'}}).webp().toBuffer();file={buffer,size:buffer.length,mimetype:'image/webp'};
  fingerprint=wordImageFingerprint(await access.requireReadable(admin,'noun'));
 });
 afterEach(async()=>{expect(path.relative(await fs.realpath(os.tmpdir()), await fs.realpath(path.dirname(root)))).toBe('');expect(path.basename(root).startsWith('wk-pilot-guard-')).toBe(true);await fs.rm(root,{recursive:true,force:true});delete process.env.WORD_IMAGES_ENABLED;});
 it('fingerprint ignores translation ordering and timestamps but detects meaning changes',()=>{
  const word={german:'Tisch',article:'der',grammaticalNumber:'singular',translations:[{language:'ru',text:'стол'},{language:'en',text:'table'}]};
  expect(wordImageFingerprint(word)).toBe(wordImageFingerprint({...word,translations:[...word.translations].reverse()}));
  expect(wordImageFingerprint(word)).not.toBe(wordImageFingerprint({...word,german:'Stuhl'}));
  expect(wordImageFingerprint(word)).not.toBe(wordImageFingerprint({...word,translations:[{language:'ru',text:'другое'}]}));
 });
 it('writes through the real encoder/store and passes the real administrator audit context',async()=>{
  const saved=await auditActor.run({id:admin.id,role:'ADMIN'},()=>service.save(admin,'noun',null,file,fingerprint));
  expect(saved.image!.width).toBe(80);expect(rows.size).toBe(1);const row=rows.get('noun');expect((await store.read(row.storageKey,row.sha256,row.bytes)).length).toBe(row.bytes);
  expect(fixture.db.$executeRaw.mock.calls.some((args:any[])=>args.includes(admin.id)&&args.includes('ADMIN'))).toBe(true);
 });
 it.each([{german:'Stuhl'},{article:'die'},{publicationStatus:'PENDING_REVIEW'},{verbForms:[{id:'unexpected'}]}])('rejects changed noun %j before writing any file',async patch=>{
  Object.assign(fixture.words.get('noun')!,patch);await expect(service.save(admin,'noun',null,file,fingerprint)).rejects.toMatchObject({status:409});
  expect(await fs.readdir(root)).toHaveLength(0);expect(rows.size).toBe(0);
 });
 it('checks translations again after acquiring the edit lock and rolls back on a race',async()=>{
  const previous=structuredClone(fixture.words.get('noun'));const begin=access.beginEdit.bind(access);
  jest.spyOn(access,'beginEdit').mockImplementation(async(tx,user,id)=>{await begin(tx,user,id);fixture.translations.get('ru')!.text='changed meaning';});
  await expect(service.save(admin,'noun',null,file,fingerprint)).rejects.toMatchObject({status:409});expect(rows.size).toBe(0);
  expect(fixture.words.get('noun')).toEqual(previous);expect(fixture.translations.get('ru')!.text).toBe('стол');
 });
 it('never overwrites an image created since the inventory',async()=>{
  rows.set('noun',{revision:'concurrent',sha256:'old'});await expect(service.save(admin,'noun',null,file,fingerprint)).rejects.toMatchObject({status:409});
  expect(rows.get('noun').revision).toBe('concurrent');expect(await fs.readdir(root)).toHaveLength(0);
 });
 it('the inventory guard does not grant normal users administrator access',async()=>{
  await expect(service.save(userA,'noun',null,file,fingerprint)).rejects.toMatchObject({status:403});expect(rows.size).toBe(0);
 });
});
