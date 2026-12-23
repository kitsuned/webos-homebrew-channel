// Spotlight calls both methods on the first focus change on webOS 1.x.
const proto = Element.prototype;
if (!proto.matches) proto.matches = proto.webkitMatchesSelector;
if (!proto.closest) {
  proto.closest = function closest(selector) {
    if (this.matches(selector)) return this;
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.matches(selector)) return node;
    }
    return null;
  };
}

if (!proto.scrollTo) {
  proto.scrollTo = function scrollTo(x, y) {
    this.scrollLeft = x;
    this.scrollTop = y;
  };
}

if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = window.webkitRequestAnimationFrame;
  window.cancelAnimationFrame = window.webkitCancelAnimationFrame;
}

// Earlier WebKit ignores the force argument to classList.toggle.
const classes = document.createElement('div').classList;
if (classes.toggle('test', false)) {
  const toggle = DOMTokenList.prototype.toggle;
  DOMTokenList.prototype.toggle = function toggleClass(name, force) {
    if (arguments.length === 1) return toggle.call(this, name);
    if (force) this.add(name);
    else this.remove(name);
    return Boolean(force);
  };
}

// VirtualGridList positions its tiles with inline transforms, outside Autoprefixer.
const style = document.createElement('div').style;
for (const name of ['transform', 'transformOrigin', 'animation', 'animationName', 'animationDuration']) {
  const prefixed = 'webkit' + name[0].toUpperCase() + name.slice(1);
  if (!(name in style) && prefixed in style) {
    Object.defineProperty(CSSStyleDeclaration.prototype, name, {
      configurable: true,
      get() {
        return this[prefixed];
      },
      set(value) {
        this[prefixed] = value;
      },
    });
  }
}

// Moonstone sets vertical thumb size and position through CSS custom properties.
style.setProperty('--probe', '1');
if (!style.getPropertyValue('--probe')) {
  document.documentElement.classList.add('no-css-vars');
  const setProperty = CSSStyleDeclaration.prototype.setProperty;
  CSSStyleDeclaration.prototype.setProperty = function setStyle(name, value, priority) {
    if (name === '--scrollbar-size-ratio') {
      this.thumbRatio = Number(value) || 1;
    } else if (name === '--scrollbar-progress-ratio') {
      const ratio = this.thumbRatio || 1;
      const offset = (1 - ratio) * (Number(value) || 0) * 100;
      this.transformOrigin = 'top';
      this.transform = `translateY(${offset}%) scaleY(${ratio})`;
    } else {
      setProperty.call(this, name, value, priority || '');
    }
  };
}
