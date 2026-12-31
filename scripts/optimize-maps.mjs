import sharp from 'sharp';
import {existsSync} from 'node:fs';
import {readdir,readFile,stat,writeFile} from 'node:fs/promises';
const directory=process.argv[2]??'.tools/extracted/panorama/images/crosshair';
// The original PNGs are not in the repository. Without them (and no directory given) only the placeholders are rebuilt.
if(process.argv[2]||existsSync(directory))for(const name of await readdir(directory)){
  if(!name.endsWith('.png'))continue;
  const source=`${directory}/${name}`,destination=`public/maps/${name.replace('xhair_','').replace('_png','').replace('.png','.webp')}`;
  await sharp(source).webp({quality:88}).toFile(destination);
  console.log(name,(await stat(source)).size,'=>',(await stat(destination)).size);
}
// A tiny copy of every map goes into the app bundle and is shown until the real image has arrived.
// Made from the shipped WebP so anyone can reproduce it. 64x36 keeps the exact 16:9 shape, so both images crop alike;
// blurring before encoding hides the pixel grid when it is enlarged, and makes the file smaller.
const placeholders={};
for(const name of (await readdir('public/maps')).filter(file=>file.endsWith('.webp')).sort()){
  const small=await sharp(await readFile(`public/maps/${name}`)).resize(64,36).png().toBuffer();
  const data=await sharp(small).blur(1).webp({quality:50,effort:6}).toBuffer();
  placeholders[name.replace('.webp','')]=`data:image/webp;base64,${data.toString('base64')}`;
  console.log(name,'placeholder',data.length);
}
await writeFile('src/map-placeholders.json',JSON.stringify(placeholders,null,2)+'\n');
