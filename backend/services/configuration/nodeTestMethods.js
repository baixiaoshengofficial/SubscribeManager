const { methods, batchSize, downloadBudgets } = require("../../../config/node-tests.json");
const downloadMethods = new Set(methods.filter(test => test.streams).map(test => test.method));
const additionalTests = new Set(methods.map(test => test.method).filter(method => method !== "proxy"));
const sortableTests = new Map(methods.map(test => [test.orderBy, test.method]));

module.exports = { batchSize, downloadMethods, downloadBudgets, additionalTests, sortableTests };
