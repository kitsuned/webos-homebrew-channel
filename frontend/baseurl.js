// https://www.ietf.org/rfc/rfc3986.txt - page 50
function parseURL(url) {
  var re = new RegExp('^(([^:/?#]+):)?(//([^/?#]*))?([^?#]*)(\\?([^#]*))?(#(.*))?');
  var res = url.match(re);
  return {
    scheme: res[2],
    authority: res[4],
    path: res[5],
    query: res[7],
    fragment: res[9],
  };
}

/**
 * Resolve URL url based off URL base (equivalent API to nodejs url.resolve with
 * arguments flipped)
 */
export function resolveURL(url, base) {
  var p1 = parseURL(url);
  var p2 = parseURL(base);

  if (p1.scheme) return url;

  if (p1.path.indexOf('/') == 0) {
    return p2.scheme + '://' + p2.authority + p1.path + (p1.query ? '?' + p1.query : '');
  } else {
    var b = p2.path.lastIndexOf('/') != -1 ? p2.path.substring(0, p2.path.lastIndexOf('/')) : p2.path;
    return p2.scheme + '://' + p2.authority + b + '/' + p1.path + (p1.query ? '?' + p1.query : '');
  }
}
