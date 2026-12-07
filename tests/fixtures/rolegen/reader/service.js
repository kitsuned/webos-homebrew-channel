/* global require */
/* eslint-disable no-var, prefer-arrow-callback, @typescript-eslint/no-var-requires -- webOS uses legacy Node.js. */
// eslint-disable-next-line import/no-extraneous-dependencies -- Provided by webOS.
var Service = require('webos-service');
var names = require('./services.json').services;

names.forEach(function (entry) {
  var service = new Service(entry.name);
  // Proxies a call, so that the groups of each bus name can be probed.
  service.register('call', function (message) {
    service.call(message.payload.uri, message.payload.params || {}, function (response) {
      message.respond({ returnValue: true, response: response.payload });
    });
  });
});
