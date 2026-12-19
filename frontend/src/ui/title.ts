// Capture the product name from index.html before navigation changes the title.
const productName = document.title;

export function setPageTitle(title: string) {
  document.title = title ? title + " · " + productName : productName;
}
