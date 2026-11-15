const read = (storage, key) => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

const write = (storage, key, value) => {
  try {
    storage.setItem(key, value);
  } catch {
    return;
  }
};

export const session = {
  get: (key) => read(sessionStorage, key),
  set: (key, value) => write(sessionStorage, key, value),
};

export const local = {
  get: (key) => read(localStorage, key),
  set: (key, value) => write(localStorage, key, value),
};
