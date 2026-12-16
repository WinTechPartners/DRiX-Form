'use strict';
const { makeApp, loadForms } = require('./src/app');
const { makeStore } = require('./src/store');
const { makeClient } = require('./src/modules');
const { makeMailer } = require('./src/mailer');
const { makePipeline } = require('./src/pipeline');

const forms = loadForms(process.env);
const store = makeStore(process.env.DATA_DIR || './data');
const pipeline = makePipeline({ store, callModule: makeClient(), send: makeMailer(), forms });
const port = process.env.PORT || 8080;
makeApp({ forms, store, pipeline }).listen(port, () => console.log(`DRiX Form on :${port}`));
