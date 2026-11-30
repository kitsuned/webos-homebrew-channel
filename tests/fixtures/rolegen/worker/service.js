/* global require */
/* eslint-disable no-var, prefer-arrow-callback, @typescript-eslint/no-var-requires -- webOS uses legacy Node.js. */
// eslint-disable-next-line import/no-extraneous-dependencies -- Provided by webOS.
var Service = require('webos-service');
var id = require('./services.json').id;

var service = new Service(id);
service.register('ping', function (message) {
  message.respond({ returnValue: true, name: id });
});
