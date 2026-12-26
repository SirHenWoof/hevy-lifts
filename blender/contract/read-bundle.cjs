'use strict';
// Reference reader for hevy-clips/1 (spec: blender/contract/bundle-v1.md).
// parseBundle() has no Node dependencies so viewer code can copy it; loadBundle() is the Node file helper.
const SCHEMA='hevy-clips/1';

function parseBundle(bundle,buffer){
 if(bundle.schema!==SCHEMA)throw Error('Unsupported bundle schema '+bundle.schema);
 if(bundle.fps!==30)throw Error('hevy-clips/1 requires fps 30');
 const bytes=buffer instanceof ArrayBuffer?new Uint8Array(buffer):new Uint8Array(buffer.buffer,buffer.byteOffset,buffer.byteLength);
 if(bytes.byteLength!==bundle.clipsData.bytes)throw Error('clips.bin size does not match bundle.json');
 // Copy into an aligned little-endian Float32Array (DataView keeps it correct on any host).
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const all=new Float32Array(bytes.byteLength/4);
 for(let i=0;i<all.length;i++)all[i]=view.getFloat32(4*i,true);
 const clips=new Map();
 for(const c of bundle.clips){
  const tracks={};
  for(const [name,t] of Object.entries(c.tracks)){
   const start=t.offset/4,len=c.samples*t.width;
   if(t.offset%4||start+len>all.length)throw Error('Track out of range '+c.id+'.'+name);
   tracks[name]={data:all.subarray(start,start+len),width:t.width,stride:t.stride,channels:t.channels};
  }
  clips.set(c.id,makeClip(c,tracks,bundle.fps));
 }
 return {schema:bundle.schema,quality:bundle.quality,fps:bundle.fps,mesh:bundle.mesh,clips,ids:[...clips.keys()]};
}

function makeClip(meta,tracks,fps){
 const n=meta.samples;
 const nb=tracks.bones.channels.length,ne=tracks.equipment.channels.length;
 const out={
  bones:new Float32Array(nb*16),               // 4x4 column-major per bone, slot order = tracks.bones.channels
  morph:new Float32Array(tracks.morph.width),
  act:new Float32Array(tracks.activation.width), // order = tracks.activation.channels
  grips:new Float32Array(8),                    // L x,y,z,contact, R x,y,z,contact
  equipment:new Float32Array(ne*16),            // 4x4 column-major per object, order = tracks.equipment.channels
 };
 // Linear interpolation between samples, identical to src/decode.js useRig().
 function lerp(track,t,target,expand){
  const f=Math.min(Math.max(t,0),meta.duration)*fps,i=Math.min(Math.floor(f),n-2),w=f-i;
  const a=i*track.width,b=a+track.width,d=track.data;
  if(!expand){for(let k=0;k<track.width;k++)target[k]=d[a+k]*(1-w)+d[b+k]*w;return}
  for(let m=0;m<track.width/12;m++){
   const h=16*m,s=12*m;
   for(let c=0;c<4;c++){for(let j=0;j<3;j++)target[h+4*c+j]=d[a+s+3*c+j]*(1-w)+d[b+s+3*c+j]*w;target[h+4*c+3]=c===3?1:0}
  }
 }
 return {
  ...meta,tracks,
  row:(name,i)=>tracks[name].data.subarray(i*tracks[name].width,(i+1)*tracks[name].width),
  // t in seconds within [0,duration]; the player owns wrapping (t % duration) for looping clips.
  sample(t){
   lerp(tracks.bones,t,out.bones,true);lerp(tracks.morph,t,out.morph);lerp(tracks.activation,t,out.act);
   lerp(tracks.grips,t,out.grips);lerp(tracks.equipment,t,out.equipment,true);
   return out;
  },
 };
}

function loadBundle(dir){
 const fs=require('node:fs'),path=require('node:path');
 const bundle=JSON.parse(fs.readFileSync(path.join(dir,'bundle.json'),'utf8'));
 return parseBundle(bundle,fs.readFileSync(path.join(dir,bundle.clipsData.file)));
}

module.exports={SCHEMA,parseBundle,loadBundle};
