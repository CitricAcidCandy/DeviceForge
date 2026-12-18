export function saveFile(content: Blob, filename: string): void {
  const url = URL.createObjectURL(content);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}
