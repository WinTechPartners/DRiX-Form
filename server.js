'use strict';
const { makeApp, loadForms } = require('./src/app');
const { makeStore } = require('./src/store');
const { makeClient } = require('./src/modules');
const { makeMailer } = require('./src/mailer');
const { makePipeline } = require('./src/pipeline');
const { makeTde } = require('./src/tde');

const forms = loadForms(process.env);
const store = makeStore(process.env.DATA_DIR || './data');
const tde = makeTde();
const pipeline = makePipeline({ store, callModule: makeClient(), send: makeMailer(), forms, tde });
const port = process.env.PORT || 8080;
makeApp({ forms, store, pipeline, tde }).listen(port, () => console.log(`DRiX Form on :${port}`));
