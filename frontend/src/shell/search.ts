export function createSearch() {
  let query = "";
  let active = false;
  return {
    get query() {
      return query;
    },
    get active() {
      return active;
    },
    open(text = query) {
      active = true;
      query = text;
    },
    clear() {
      query = "";
    },
    close() {
      active = false;
      query = "";
    },
  };
}
