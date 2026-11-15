const svgNs = 'http://www.w3.org/2000/svg';

const applyProps = (element, props) => {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (key === 'class') {
      element.setAttribute('class', value);
    } else if (key === 'dataset') {
      Object.assign(element.dataset, value);
    } else if (key === 'style') {
      for (const [name, styleValue] of Object.entries(value)) {
        element.style.setProperty(name, styleValue);
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      element.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'value' && 'value' in element) {
      element.value = value;
    } else if (key === 'checked' && 'checked' in element) {
      element.checked = Boolean(value);
    } else {
      element.setAttribute(key, value === true ? '' : String(value));
    }
  }
};

const appendChildren = (element, children) => {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) {
      continue;
    }
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
};

export const h = (tag, props, ...children) => {
  const element = document.createElement(tag);
  applyProps(element, props);
  appendChildren(element, children);
  return element;
};

export const s = (tag, props, ...children) => {
  const element = document.createElementNS(svgNs, tag);
  applyProps(element, props);
  appendChildren(element, children);
  return element;
};

export const mount = (target, ...children) => {
  target.replaceChildren();
  appendChildren(target, children);
};
