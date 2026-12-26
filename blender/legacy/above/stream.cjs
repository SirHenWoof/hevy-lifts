const fs=require('node:fs'),{once}=require('node:events');
(async()=>{
 for(let k=0;k<60;k++){
  const name='frames/f'+('00'+(k===59?0:k)).slice(-3)+'.png';
  while(true){
   if(fs.existsSync(name)){
    let data=fs.readFileSync(name);
    if(data.length>9000&&data.toString('ascii',data.length-8,data.length-4)==='IEND'){
     if(!process.stdout.write(data))await once(process.stdout,'drain');
     break;
    }
   }
   throw Error('Render missing or incomplete: '+name);
  }
 }
})().catch(e=>{console.error(e);process.exit(1)});
