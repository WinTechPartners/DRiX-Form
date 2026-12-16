'use strict';
const contract = require('../contract.json');
const scan = require('./individual-scan');
const run = (input) => scan.scanIndividual(input);
module.exports = { contract, run, ...scan };
