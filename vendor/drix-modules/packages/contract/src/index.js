// @drix/contract: the card shape and the two rules every module obeys.
//   1. No claim without a source (uncited findings are dropped).
//   2. A thin card says so (status "thin"), a failing module returns "failed".
// Contains no prompt and no business rule.
'use strict';
module.exports = { ...require('./define'), ...require('./grounded'), ...require('./hash'), ...require('./serve') };
