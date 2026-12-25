export class PageWriter {
  private readonly finished: string[] = [];
  private current = '';
  private separator = '';
  private broken = false;

  get hasPageBreaks(): boolean {
    return this.broken;
  }

  write(text: string): void {
    this.current += (this.current === '' ? '' : this.separator) + text;
    this.separator = '';
  }

  endLine(): void {
    if (!this.separator.endsWith('\t')) {
      this.separator = this.separator === '' ? '\n' : '\n\n';
    }
  }

  nextCell(): void {
    this.separator = `${this.separator.replaceAll('\n', '')}\t`;
  }

  endRow(): void {
    this.separator = '\n';
  }

  breakPage(): void {
    this.broken = true;
    if (this.current.trim() !== '') {
      this.finished.push(this.current);
    }
    this.current = '';
    this.separator = '';
  }

  pages(): readonly string[] {
    return this.current.trim() === '' ? this.finished : [...this.finished, this.current];
  }
}
