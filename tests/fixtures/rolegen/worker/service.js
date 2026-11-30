/* global process, require */
/* eslint-disable no-var, prefer-arrow-callback, @typescript-eslint/no-var-requires -- webOS uses legacy Node.js. */
// eslint-disable-next-line import/no-extraneous-dependencies -- Provided by webOS.
var Service = require('webos-service');
var id = require('./services.json').id;
var reader = 'luna://com.kitsuned.rolegenstub.reader';

var service = new Service(id);
service.register('check', function (message) {
  service.call(reader + '/getLux', {}, function (lux) {
    service.call(reader + '/internal', {}, function (internal) {
      service.call(reader + '.alias/getLux', {}, function (alias) {
        message.respond({
          returnValue: true,
          uid: process.getuid(),
          lux: lux.payload,
          internal: internal.payload,
          alias: alias.payload,
        });
      });
    });
  });
});
