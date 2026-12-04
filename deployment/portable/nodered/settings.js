module.exports = {
  uiPort: process.env.PORT || 1880,
  httpNodeRoot: '/',
  flowFile: 'flows.json',
  credentialSecret: process.env.NODE_RED_CREDENTIAL_SECRET || false,
  functionGlobalContext: {
    fs: require('fs'),
    Database: require('better-sqlite3')
  },
  editorTheme: { projects: { enabled: false } },
  logging: { console: { level: 'warn', metrics: false, audit: false } },
  httpNodeCors: { origin: false },
  httpNodeMiddleware: function(req, res, next) { next(); }
};
