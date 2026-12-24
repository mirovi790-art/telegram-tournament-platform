import fs from 'node:fs'
import ts from 'typescript'

const fileName = new URL('../src/App.tsx', import.meta.url)
const source = fs.readFileSync(fileName, 'utf8')
const result = ts.transpileModule(source, {
  fileName: 'src/App.tsx',
  reportDiagnostics: true,
  compilerOptions: {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
  },
})
const errors = (result.diagnostics || []).filter((item) => item.category === ts.DiagnosticCategory.Error)
if (errors.length) {
  for (const error of errors) console.error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  process.exitCode = 1
} else {
  console.log('Frontend TSX: синтаксис корректен.')
}
