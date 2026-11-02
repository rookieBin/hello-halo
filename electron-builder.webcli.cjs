const fs = require('node:fs')
const path = require('node:path')
const base = require('./electron-builder.cjs')

module.exports = {
  ...base,
  files: [...base.files, '!resources/webcli-runtime{,/**/*}'],
  extraResources: [...(base.extraResources || []), { from: 'resources/webcli-runtime', to: 'webcli-runtime', filter: ['**/*', '!node_modules{,/**/*}'] },
    { from: 'resources/webcli-runtime/node_modules', to: 'webcli-runtime/node_modules' }],
  beforePack: async context => {
    for (const file of ['runtime.json', 'node_modules/weworker-webcli/index.js', 'node_modules/weworker-webcli/host-page.js']) {
      if (!fs.existsSync(path.join(__dirname, 'resources/webcli-runtime', file))) throw new Error('Build the WebCLI runtime with npm run runtime:webcli before packaging.')
    }
    if (typeof base.beforePack === 'function') await base.beforePack(context)
    else if (base.beforePack) await require(path.resolve(__dirname, base.beforePack))(context)
  },
}
