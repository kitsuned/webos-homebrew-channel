/* global process, require */
/* eslint-disable no-var, prefer-arrow-callback, @typescript-eslint/no-var-requires -- webOS uses legacy Node.js. */
// eslint-disable-next-line import/no-extraneous-dependencies -- Provided by webOS.
var Service = require('webos-service');
var id = require('./services.json').id;
var aliasName = id + '.alias';
var sessionName = id + '.session-' + process.pid;

var service = new Service(id);
var alias = new Service(aliasName);
new Service(sessionName);

function getLux(message) {
  message.respond({ returnValue: true, lux: 120 });
}

service.register('getLux', getLux);
alias.register('getLux', getLux);
service.register('internal', function (message) {
  message.respond({ returnValue: true });
});
service.register('ping', function (message) {
  message.respond({ returnValue: true, names: [id, aliasName, sessionName] });
});
