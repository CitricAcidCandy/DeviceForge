import { editor, languages, Uri } from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/editor/contrib/bracketMatching/browser/bracketMatching.js';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController.js';
import 'monaco-editor/esm/vs/editor/contrib/folding/browser/folding.js';
import 'monaco-editor/esm/vs/editor/contrib/format/browser/formatActions.js';
import 'monaco-editor/esm/vs/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/esm/vs/editor/contrib/linesOperations/browser/linesOperations.js';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/esm/vs/language/json/monaco.contribution.js';
import type { JsonValue } from '@deviceforge/plugin-sdk';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker.js?worker';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';

// Bundle the workers with the host; never request a CDN or remote schema.
const previous=window.MonacoEnvironment;
const environment:NonNullable<typeof previous>={
  ...previous,
  getWorker(id,label) {
    if(label==='json') return new JsonWorker();
    if(label==='editorWorkerService') return new EditorWorker();
    return previous?.getWorker?.(id,label) ?? new EditorWorker();
  }
};
const defaults=languages.json.jsonDefaults;
const schemas=new Map<string,JsonValue>();
let original=defaults.diagnosticsOptions;
let sequence=0;

// Monaco takes resolved hex colors, not CSS variables. Resolve light-dark(),
// custom properties and alternate color spaces only when the app theme changes.
const themeName='deviceforge-studio';
function applyPalette() {
  const probe=document.createElement('span');
  probe.style.cssText='position:fixed;visibility:hidden;pointer-events:none';
  document.body.append(probe);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=1;
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  const dark=getComputedStyle(probe).colorScheme==='dark';
  const prefix=dark?'--editor-dark-':'--editor-light-';
  function color(token:string) {
    probe.style.color='var(--editor-'+token+', var('+prefix+token+'))';
    ctx.fillStyle=getComputedStyle(probe).color;
    ctx.fillRect(0,0,1,1);
    return '#'+Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3),v=>v.toString(16).padStart(2,'0')).join('');
  }
  try {
    const bg=color('background'), ink=color('foreground'), muted=color('muted'), gutter=color('gutter');
    const accent=color('accent'), key=color('key'), literal=color('literal'), number=color('number');
    editor.defineTheme(themeName,{
      base:dark?'vs-dark':'vs',inherit:true,
      rules:[
        {token:'string.key.json',foreground:key.slice(1),fontStyle:'bold'},
        {token:'string.value.json',foreground:color('string').slice(1)},
        {token:'number',foreground:number.slice(1)},
        {token:'keyword',foreground:literal.slice(1)},
        {token:'delimiter',foreground:muted.slice(1)},
      ],
      colors:{
        'editor.background':bg,'editor.foreground':ink,'editorGutter.background':gutter,
        'editorLineNumber.foreground':muted,'editorLineNumber.activeForeground':key,
        'editorCursor.foreground':key,'editor.lineHighlightBackground':accent+(dark?'17':'37'),
        'editor.lineHighlightBorder':'#00000000','editor.selectionBackground':key+'36',
        'editor.inactiveSelectionBackground':key+'20','editor.selectionHighlightBackground':accent+'40',
        'editor.findMatchBackground':accent+'82','editor.findMatchHighlightBackground':number+'30',
        'editorIndentGuide.background1':muted+'33','editorIndentGuide.activeBackground1':key+'99',
        'editorBracketHighlight.foreground1':key,'editorBracketHighlight.foreground2':literal,
        'editorBracketHighlight.foreground3':number,'editorError.foreground':color('error'),
        'editorWarning.foreground':color('warning'),'editorWidget.background':gutter,
        'editorWidget.foreground':ink,'editorWidget.border':muted+'55','focusBorder':key,
        'input.background':bg,'input.foreground':ink,'list.activeSelectionBackground':key,
        'list.activeSelectionForeground':bg,
      },
    });
  } finally {probe.remove();}
}

let watcher:MutationObserver|undefined;
function watchPalette() {
  applyPalette();
  watcher=new MutationObserver(records=>{
    if(records.some(record=>record.type==='attributes' ||
      [...record.addedNodes,...record.removedNodes].some(n=>n instanceof HTMLElement && n.hasAttribute('data-deviceforge-theme')))) {
      applyPalette();
      editor.setTheme(themeName);
    }
  });
  watcher.observe(document.documentElement,{attributeFilter:['class','style']});
  watcher.observe(document.head,{childList:true});
}

function updateSchemas() {
  defaults.setDiagnosticsOptions(schemas.size ? {
    ...original, validate:true, allowComments:false, enableSchemaRequest:false,
    schemas:[...(original.schemas??[]), ...Array.from(schemas,([uri,schema])=>({
      uri:uri+'.schema.json', fileMatch:[uri], schema,
    }))],
  } : original);
}

export function mount(node:HTMLElement,raw:string,schema:JsonValue,readOnly:boolean,change:(s:string)=>void) {
  if(!schemas.size) {
    watchPalette();
    original=defaults.diagnosticsOptions;
    window.MonacoEnvironment=environment;
  }
  const uri=Uri.parse('inmemory://deviceforge/config-'+(++sequence)+'.json');
  schemas.set(uri.toString(),schema);
  updateSchemas();
  const model=editor.createModel(raw,'json',uri);
  model.updateOptions({tabSize:2,insertSpaces:true});
  const release=()=>{
    model.dispose();
    schemas.delete(uri.toString());
    updateSchemas();
    if(!schemas.size) {
      watcher?.disconnect();
      watcher=undefined;
      if(window.MonacoEnvironment===environment) window.MonacoEnvironment=previous;
    }
  };
  let view:editor.IStandaloneCodeEditor;
  try {
    view=editor.create(node,{
      model,readOnly,theme:themeName,fontFamily:getComputedStyle(node).getPropertyValue('--font-mono').trim(),ariaLabel:'配置 JSON',automaticLayout:true,
      minimap:{enabled:false},fontSize:14,lineHeight:23,wordWrap:'on',scrollBeyondLastLine:false,
      lineNumbersMinChars:3,padding:{top:14,bottom:14},folding:true,showFoldingControls:'always',
      formatOnPaste:true,tabSize:2,insertSpaces:true,detectIndentation:false,
      fixedOverflowWidgets:true,stickyScroll:{enabled:false},
    });
  } catch(error) { release(); throw error; }
  let syncing=false;
  const listener=model.onDidChangeContent(()=>{if(!syncing) change(model.getValue());});
  return {
    sync(text:string,locked:boolean) {
      view.updateOptions({readOnly:locked});
      if(model.getValue()===text) return;
      syncing=true;
      try {
        view.pushUndoStop();
        view.executeEdits('configuration',[{range:model.getFullModelRange(),text}]);
        view.pushUndoStop();
      } finally { syncing=false; }
    },
    dispose(){listener.dispose();view.dispose();release();},
  };
}
