// Offers text as a file for download. The browser puts it into its download folder
// (with the same name it usually appends a number).
export function downloadText(fileName, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: fileName, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Offers a finished file (a recorded clip) for download.
export function downloadBlob(fileName, blob) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: fileName, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  // Large clips need a moment until the browser has written them; the address stays valid for a few minutes.
  setTimeout(() => URL.revokeObjectURL(url), 300000);
}
