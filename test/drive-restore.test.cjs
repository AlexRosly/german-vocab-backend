const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const {runRestore,selectBackup,REMOTE,DOCKER_HOST}=require('../scripts/check-drive-restore.cjs');
function fixture(fail){const home=fs.mkdtempSync(path.join(os.tmpdir(),'wk-restore-drill-')),config={home,rclone:path.join(home,'rclone'),config:path.join(home,'private.conf')};const calls=[],dump='PGDMPsynthetic',project='synthetic archive',stamp='2026-11-19_03-30-00';let label;
 function run(command,args,options){calls.push({command,args,options});assert.equal(options.env.DATABASE_URL,undefined);assert.equal(options.env.DIRECT_URL,undefined);assert.equal(options.env.DOCKER_HOST,undefined);const ok=stdout=>({status:0,stdout:stdout||'',stderr:''});const rclone=command===config.rclone;
 if(rclone){if(args.includes('listremotes'))return ok('wortkarten-drive-own:\n');const i=args.indexOf('lsjson');if(i!==-1)return ok(JSON.stringify(args[i+1].endsWith('/database')?[{Name:'db-neon-'+stamp+'.dump',Size:dump.length,IsDir:false}]:fail==='pair'?[]:[{Name:'project-'+stamp+'.tar.gz',Size:project.length,IsDir:false}]));const c=args.indexOf('copyto');if(c!==-1){assert(args[c+1].startsWith(REMOTE+'/'));assert(args[c+2].startsWith(home+path.sep));assert(args.includes('--immutable'));fs.writeFileSync(args[c+2],args[c+1].includes('/database/')?dump:project);return ok();}if(args.includes('check')){assert(args.includes('--download'));assert(args.includes('--one-way'));if(fail==='check')return {status:1,stderr:'SIMULATED_CREDENTIAL_MUST_STAY_PRIVATE'};fs.writeFileSync(args[args.indexOf('--combined')+1],fail==='emptycheck'?'':'= '+args[args.indexOf('--include')+1].slice(1)+'\n');return ok();}}
 if(command==='python3'){if(args[0]==='--version')return ok('Python 3.8.10');if(args[0].endsWith('verify-image-files.py')){assert.equal(path.basename(args[1]),'project-restored');assert.equal(JSON.parse(options.input).length,1);if(fail==='imagefailure')return {status:1,stderr:'Image restoration verification failed: image_file_missing'};return ok(JSON.stringify({imageFilesVerified:1}));}assert(args[0].endsWith('restore-project-check.py'));return ok(JSON.stringify({projectFilesRestored:3,projectBytesRestored:100}));}
 if(command==='docker'){assert.deepEqual(args.slice(0,2),['--host',DOCKER_HOST]);const a=args.slice(2);if(a[0]==='image')return ok('[]');if(a[0]==='run'){label=a[a.indexOf('--label')+1].split('=')[1];assert(a.includes('--rm'));assert.equal(a[a.indexOf('--network')+1],'none');assert.equal(a[a.indexOf('--memory')+1],'768m');assert(!a.includes('-p')&&!a.includes('--publish')&&!a.includes('--mount')&&!a.includes('--volume'));assert.equal(a.at(-1),'postgres:18.7');assert(options.env.POSTGRES_PASSWORD);return ok('a'.repeat(64));}if(a[0]==='inspect')return ok(fail==='identity'?'FOREIGN_LABEL':label);if(a[0]==='exec'&&a.includes('pg_restore')){assert(a.includes('--dbname'));assert.equal(a[a.indexOf('--dbname')+1],'wortkarten_restore');assert(a.includes('--single-transaction'));if(fail==='restore')return {status:1,stderr:'private SQL must stay in the test directory'};}if(a[0]==='exec'&&a.includes('psql')&&a.at(-1).includes('server_version_num'))return ok(fail==='oldversion'?'180006':fail==='wrongmajor'?'190000':fail==='badversion'?'bad version':'180007');if(a[0]==='exec'&&a.includes('psql')&&a.at(-1).includes("to_regclass('public.word_images')"))return ok(['images','imagefailure'].includes(fail)?'t':'f');if(a[0]==='exec'&&a.includes('psql')&&a.at(-1).includes('json_agg'))return ok(JSON.stringify([{key:'12345678-1234-4234-9234-123456789abc.webp',bytes:20,sha256:'0'.repeat(64)}]));if(a[0]==='exec'&&a.includes('psql'))return ok(JSON.stringify({words:3734,examples:3751,users:7,dictionaryEntries:5350,sessions:38,answers:1285,progress:388,migrations:19}));return ok();}
 throw Error('Unexpected command');}
 return {home,config,calls,run,close(){assert.equal(path.dirname(fs.realpathSync(home)),fs.realpathSync(os.tmpdir()));assert(path.basename(home).startsWith('wk-restore-drill-'));fs.rmSync(home,{recursive:true});}};}
test('backup selection rejects unsafe/duplicate/missing/oversized candidates and picks the newest valid name',()=>{const item={Name:'db-neon-2026-11-19_03-30-00.dump',Size:123};assert.equal(selectBackup([{...item,Name:'../escape.dump'}, {...item,Name:'db-neon-2026-11-18_03-30-00.dump'},item]).Name,item.Name);for(const list of [[],[item,item],[{...item,Size:2**31}],[{...item,Size:-1}],{}])assert.throws(()=>selectBackup(list));});
test('check-config makes no cloud transfer, container or report',async()=>{const f=fixture();try{assert.deepEqual(await runRestore(f.config,{run:f.run,checkOnly:true}),{configurationReady:true,downloaded:false,restored:false});assert(!fs.existsSync(path.join(f.home,'backups')));assert(!f.calls.some(c=>c.args.includes('copyto')||c.args.includes('run')||c.args.includes('lsjson')));}finally{f.close();}});
test('drill downloads and checks both paired objects, restores privately and removes only its labelled container',async()=>{const f=fixture();try{const r=await runRestore(f.config,{run:f.run});assert.equal(r.restored,true);assert.equal(r.restoreImage,'postgres:18.7');assert.equal(r.serverVersion,180007);assert.equal(r.cloudDownloadVerified,true);assert.equal(r.counts.words,3734);assert.match(r.sha256.database,/^[a-f0-9]{64}$/);assert.equal(f.calls.filter(c=>c.args.includes('check')).length,2);const removals=f.calls.filter(c=>c.command==='docker'&&c.args[2]==='rm');assert.equal(removals.length,1);assert.match(removals[0].args.at(-1),/^wortkarten-restore-check-[a-f0-9]{32}$/);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.directory,'report.json'))).counts,r.counts);assert(!f.calls.some(c=>c.args.some(v=>v.includes('postgresql://'))));}finally{f.close();}});
test('incomplete latest backup pair stops before download or restoration',async()=>{const f=fixture('pair');try{await assert.rejects(runRestore(f.config,{run:f.run}),/listing/);assert(!f.calls.some(c=>c.args.includes('copyto')||c.args.includes('run')));}finally{f.close();}});
test('checksum failure stops before Docker, keeping raw errors private',async()=>{const f=fixture('check');try{await assert.rejects(runRestore(f.config,{run:f.run}),e=>!e.message.includes('SIMULATED_CREDENTIAL'));assert(!f.calls.some(c=>c.command==='docker'&&c.args[2]==='run'));}finally{f.close();}});
test('failed pg_restore never yields a success report and cleans its own temporary container',async()=>{const f=fixture('restore');try{await assert.rejects(runRestore(f.config,{run:f.run}),/database_restore/);assert(f.calls.some(c=>c.command==='docker'&&c.args[2]==='rm'));const base=path.join(f.home,'backups/wortkarten-restore-checks');for(const name of fs.readdirSync(base))assert(!fs.existsSync(path.join(base,name,'report.json')));}finally{f.close();}});
test('unexpected container identity blocks restore and cleanup of that container',async()=>{const f=fixture('identity');try{await assert.rejects(runRestore(f.config,{run:f.run}),/database_restore/);assert(!f.calls.some(c=>c.args.includes('pg_restore')));assert(!f.calls.some(c=>c.command==='docker'&&c.args[2]==='rm'));}finally{f.close();}});
test('project extraction restores regular files and rejects links/traversal without running archived code',()=>{const f=fixture();try{const helper=path.resolve(__dirname,'../deploy/backup/restore-project-check.py');const source=`import io,tarfile,pathlib,sys\nroot=pathlib.Path(sys.argv[1])\nfor kind in ['valid','traversal','link']:\n with tarfile.open(root/(kind+'.tar.gz'),'w:gz') as t:\n  for name,data in [('backend/package.json',b'{"name":"german-vocab-backend"}'),('backend/prisma/schema.prisma',b'generator client {}'),('backend/script.py',b'raise Exception("DO_NOT_RUN")')]:\n   i=tarfile.TarInfo(name);i.size=len(data);t.addfile(i,io.BytesIO(data))\n  if kind=='traversal':\n   i=tarfile.TarInfo('../escaped');i.size=1;t.addfile(i,io.BytesIO(b'x'))\n  if kind=='link':\n   i=tarfile.TarInfo('backend/link');i.type=tarfile.SYMTYPE;i.linkname='/etc/passwd';t.addfile(i)\n`;let r=spawnSync(process.platform==='win32'?'python':'python3',['-c',source,f.home],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);for(const kind of ['valid','traversal','link']){r=spawnSync(process.platform==='win32'?'python':'python3',[helper,path.join(f.home,kind+'.tar.gz'),path.join(f.home,'restored-'+kind)],{encoding:'utf8'});assert.equal(r.status,kind==='valid'?0:1,r.stderr);if(kind==='valid')assert.equal(JSON.parse(r.stdout).projectFilesRestored,3);}assert(!fs.existsSync(path.join(f.home,'escaped')));}finally{f.close();}});

test('a zero-file comparison is never accepted as successful verification',async()=>{const f=fixture('emptycheck');try{await assert.rejects(runRestore(f.config,{run:f.run}),/download_database/);assert(!f.calls.some(c=>c.command==='docker'&&c.args[2]==='run'));}finally{f.close();}});


test('requires patched PostgreSQL 18 before copying or restoring any dump',async()=>{for(const version of ['oldversion','wrongmajor','badversion']){const f=fixture(version);try{await assert.rejects(runRestore(f.config,{run:f.run}),/PostgreSQL 18.7/);assert(!f.calls.some(c=>c.args.includes('pg_restore')));assert(!f.calls.some(c=>c.command==='docker'&&c.args[2]==='cp'));assert(f.calls.some(c=>c.command==='docker'&&c.args[2]==='rm'));const root=path.join(f.home,'backups/wortkarten-restore-checks');const failure=JSON.parse(fs.readFileSync(path.join(root,fs.readdirSync(root)[0],'failure.json')));assert.equal(failure.reason,'restore_server_version_incompatible');}finally{f.close();}}});


test('restored image references require matching files and hashes in the paired project',()=>{
 const f=fixture();try{
 const key='12345678-1234-4234-9234-123456789abc.webp',bytes=Buffer.from('synthetic webp bytes'),folder=path.join(f.home,'backend/storage/word-images');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,key),bytes);
 const refs=[{key,bytes:bytes.length,sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex')}];
 const helper=path.resolve(__dirname,'../deploy/backup/verify-image-files.py'),python=process.platform==='win32'?'python':'python3';
 const check=rows=>spawnSync(python,[helper,f.home],{input:JSON.stringify(rows),encoding:'utf8'});
 const ok=check(refs);assert.equal(ok.status,0,ok.stderr);assert.equal(JSON.parse(ok.stdout).imageFilesVerified,1);
 // Reproduce the pathlib API available on the VPS Python 3.8 without installing
 // or changing its interpreter. The former verifier fails this valid backup.
 const legacyRunner="import pathlib,runpy,sys\nfor cls in pathlib.Path.__mro__:\n if 'is_relative_to' in cls.__dict__: delattr(cls,'is_relative_to')\nsys.argv=sys.argv[1:]\nrunpy.run_path(sys.argv[0],run_name='__main__')";
 const legacy=spawnSync(python,['-c',legacyRunner,helper,f.home],{input:JSON.stringify(refs),encoding:'utf8'});
 assert.equal(legacy.status,0,legacy.stderr);assert.equal(JSON.parse(legacy.stdout).imageFilesVerified,1);

 for(const [value,reason]of [
 [[{...refs[0],key:'../PRIVATE_SENTINEL.webp'}],'invalid_image_reference'],
 [[{...refs[0],sha256:'0'.repeat(64)}],'image_checksum_mismatch'],
 [[{...refs[0],bytes:5}],'image_size_mismatch'],
 [[null],'invalid_image_reference'],
 [[{...refs[0],key:10}],'invalid_image_reference'],
 [[{...refs[0],bytes:true}],'invalid_image_reference']
 ]){const bad=check(value);assert.equal(bad.status,1);assert.equal(bad.stderr.trim(),'Image restoration verification failed: '+reason);assert.equal(bad.stdout,'');assert(!bad.stderr.includes(f.home)&&!bad.stderr.includes('PRIVATE_SENTINEL')&&!bad.stderr.includes('Traceback'));}
 const duplicate=path.join(f.home,'another/storage/word-images');fs.mkdirSync(duplicate,{recursive:true});fs.writeFileSync(path.join(duplicate,key),bytes);
 assert.match(check(refs).stderr,/: image_file_ambiguous/);fs.unlinkSync(path.join(duplicate,key));
 fs.unlinkSync(path.join(folder,key));const missing=check(refs);assert.equal(missing.status,1);assert.match(missing.stderr,/: image_file_missing/);assert.equal(check([]).status,0);
 }finally{f.close();}
});


test('image-aware restore verifies references from the restored database before reporting success',async()=>{
 const f=fixture('images');try{
 const steps=[];const report=await runRestore(f.config,{run:f.run,notify:step=>steps.push(step)});
 assert.equal(report.imageFilesVerified,1);assert.equal(report.restored,true);assert(steps.includes('image_verification'));
 const query=f.calls.find(c=>c.command==='docker'&&c.args.at(-1).includes('json_agg'));
 assert(query.args.includes('wortkarten_restore'));assert(!query.args.some(a=>a.includes('postgresql://')));
 }finally{f.close();}
});

test('image verification failure preserves a private diagnostic and never reports restore success',async()=>{
 const f=fixture('imagefailure');try{
 await assert.rejects(runRestore(f.config,{run:f.run}),/image_verification/);
 const base=path.join(f.home,'backups/wortkarten-restore-checks'),directory=path.join(base,fs.readdirSync(base)[0]);
 assert(!fs.existsSync(path.join(directory,'report.json')));
 assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'failure.json'))).step,'image_verification');
 assert.match(fs.readFileSync(path.join(directory,'image_verification.error.log'),'utf8'),/: image_file_missing/);
 assert(f.calls.some(c=>c.command==='docker'&&c.args[2]==='rm'));
 }finally{f.close();}
});
