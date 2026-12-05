import {transform} from 'esbuild';
import {copyFile, cp, mkdir, readFile} from 'node:fs/promises';
const css = await readFile('src/style.css','utf8');
const checkedCss = await transform(css,{loader:'css',logLevel:'silent'});
if (checkedCss.warnings.length) throw new Error('Invalid CSS: '+checkedCss.warnings.map(warning=>warning.text).join('; '));
for (const [from,to] of [
  ['index.html','index.html'], ['src/style.css','style.css'], ['src-tauri/icons/icon.png','icon.png'],
  ['node_modules/react/umd/react.production.min.js','react.js'],
  ['node_modules/react-dom/umd/react-dom.production.min.js','react-dom.js']
]) await copyFile(from, 'dist/' + to);

await mkdir('dist/pdfjs', {recursive:true});
await mkdir('dist/ocr', {recursive:true});
for (const name of ['pdf.mjs','pdf.worker.mjs']) {
  await copyFile('node_modules/pdfjs-dist/legacy/build/'+name,'dist/pdfjs/'+name);
}
for (const name of ['cmaps','standard_fonts','wasm','iccs']) {
  await cp('node_modules/pdfjs-dist/'+name,'dist/pdfjs/'+name,{recursive:true});
}
for (const name of ['tesseract.min.js','worker.min.js']) {
  await copyFile('node_modules/tesseract.js/dist/'+name,'dist/ocr/'+name);
}
await copyFile('node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js','dist/ocr/tesseract-core-lstm.wasm.js');
await copyFile('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','dist/ocr/eng.traineddata.gz');

await mkdir('dist/ort', {recursive:true});
for (const name of ['ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm']) {
  await copyFile('node_modules/onnxruntime-web/dist/'+name,'dist/ort/'+name);
}
await cp('vendor/foliate','dist/foliate',{recursive:true});

const {build} = await import('esbuild');
await build({entryPoints:['node_modules/phonemize/dist/index.mjs'],bundle:true,format:'esm',minify:true,outfile:'dist/phonemize.mjs'});

await mkdir('dist/piper',{recursive:true});
for(const name of ['piper_phonemize.wasm','piper_phonemize.data'])
  await copyFile('node_modules/@diffusionstudio/piper-wasm/build/'+name,'dist/piper/'+name);
const phonemizer=await readFile('node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.js','utf8');
const {writeFile}=await import('node:fs/promises');
await writeFile('dist/piper/phonemize.mjs',phonemizer+'\nexport {createPiperPhonemize};\n');
await cp('vendor/piper','dist/piper/notices',{recursive:true});

await build({entryPoints:['src/note-markdown.ts'],bundle:true,format:'esm',minify:true,outfile:'dist/note-markdown.js'});
await copyFile('node_modules/marked/LICENSE','dist/marked-LICENSE.md');
