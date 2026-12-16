'use strict';
const contract = require('../contract.json');
const fr = require('./fit-research');
/** run({ name, url, category?, refresh? }) -> { text, cached, ... } */
const run = (input) => fr.researchSolution(input);
module.exports = { contract, run, researchCompany: fr.researchCompany, researchSolution: fr.researchSolution };
