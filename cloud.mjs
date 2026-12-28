import {publicEncrypt,randomBytes,createHash} from 'node:crypto';
import {writeFileSync,readFileSync,mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.umask(0o077);
const dir=mkdtempSync(join(tmpdir(),'tuition-'));
const put=(name,data)=>writeFileSync(join(dir,name),data,{flag:'wx',mode:0o600});
const key=randomBytes(32);
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:dir,env:{PATH:process.env.PATH,HOME:process.env.HOME},stdio:['ignore','pipe','pipe'],timeout:240000}).toString();
let stage='configuration';
try{
 put('archive.backup-key',key);
 put('reader.json',process.env.READER);
 const wrapped=publicEncrypt({key:process.env.RECIPIENT,oaepHash:'sha256'},key);
 stage='snapshot';
 const script=name=>new URL(name,import.meta.url).pathname;
 run('node',[script('daily-backup.mjs'),dir,dir]);
 const name=readdirSync(dir).find(n=>n.endsWith('.tbackup'));
 stage='isolated restore';
 run('node',[script('restore-check.mjs'),join(dir,'archive.backup-key'),join(dir,name)]);
 const bytes=Buffer.concat([Buffer.from('TCLOUD01'),wrapped,readFileSync(join(dir,name))]);
 const file=name+'.cloud';
 put(file,bytes);
 if(process.argv.includes('--local-test')){
   writeFileSync(process.argv[3],bytes,{flag:'wx',mode:0o600});
 }else{
 stage='Drive copy';
 const {client_id,client_secret,...token}=JSON.parse(process.env.DRIVE_TOKEN);
 let settings='';
 if(client_id||client_secret){
   if(!/^[a-z0-9-]+\.apps\.googleusercontent\.com$/.test(client_id)||!/^[A-Za-z0-9_-]{10,}$/.test(client_secret))throw Error();
   settings='client_id = '+client_id+'\nclient_secret = '+client_secret+'\n';
 }
 if(!token.refresh_token)throw Error();
 put('drive.conf','[vault]\ntype = drive\nscope = drive.file\n'+settings+'token = '+JSON.stringify(token)+'\n');
 const remote=(client_id?'vault:Tuition Drive Archives/':'vault:Tuition Cloud Archives/')+file;
 const drive=(...args)=>run('rclone',['--config',join(dir,'drive.conf'),...args]);
 drive('copyto','--immutable',file,remote);
 stage='Drive verification';
 const digest=createHash('sha256').update(bytes).digest('hex');
 if(drive('hashsum','SHA-256','--download',remote).trim().split(/\s+/)[0]!==digest)throw Error();
 }
 console.log('Snapshot and recovery check passed');
}catch{console.error('Backup stopped during '+stage);process.exitCode=1}
finally{key.fill(0);rmSync(dir,{recursive:true,force:true})}
