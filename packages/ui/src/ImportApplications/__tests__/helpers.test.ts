import { describe, expect, it, vi } from 'vitest';
import { importFormat, readImportFile } from '../helpers.ts';

describe('application import helpers', () => {
  it('detects the file format from its extension', () => {
    expect(importFormat('past.JSON')).toBe('json');
    expect(importFormat('tracker.export.csv')).toBe('csv');
    expect(importFormat('tracker.db')).toBe('sqlite');
    expect(importFormat('tracker.SQLITE3')).toBe('sqlite');
    expect(importFormat('tracker.sqlite')).toBe('sqlite');
    expect(importFormat('tracker.pdf')).toBeNull();
  });
  it('reads supported files and rejects other formats or oversized files', async () => {
    const file = new File(['company,state\nFictional Labs,lead\n'], 'past.csv');
    const convert = vi.fn();
    await expect(readImportFile(file, convert)).resolves.toMatchObject({
      format: 'csv',
      name: 'past.csv',
    });
    await expect(readImportFile(new File(['x'], 'tracker.pdf'), convert)).rejects.toThrow(
      'Choose a',
    );
    const large = new File(['x'.repeat(2 * 1024 * 1024 + 1)], 'large.json');
    await expect(readImportFile(large, convert)).rejects.toThrow('2 MB');
    await expect(readImportFile(new File([large], 'large.db'), convert)).rejects.toThrow('2 MB');
    expect(convert).not.toHaveBeenCalled();
  });
  it('converts binary SQLite uploads to the exact JSON used by preview and confirmation', async () => {
    const bytes = new Uint8Array([0, 128, 255, 10]);
    const converted = {
      content: '[{"company":"Fictional Labs","state":"lead"}]',
      warnings: ['Dates assumed UTC.'],
    };
    const convert = vi.fn().mockResolvedValue(converted);
    const upload = await readImportFile(new File([bytes], 'applications.db'), convert);
    expect(convert).toHaveBeenCalledWith('AID/Cg==');
    expect(upload).toEqual({
      name: 'applications.db',
      format: 'json',
      sourceFormat: 'sqlite',
      ...converted,
    });
  });
});
