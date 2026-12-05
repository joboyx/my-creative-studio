import { describe, expect, it } from 'vitest';
import { fileRights } from '../../src/core/rights.js';
import type { AssetRecord } from '../../src/core/schema/asset.js';

function record(
  id: string,
  type: AssetRecord['type'],
  parents: string[],
  rights: Partial<AssetRecord['rights']>,
): AssetRecord {
  return {
    v: 1,
    id,
    path: `assets/test/${id}`,
    type,
    hash: `sha256:${'ab'.repeat(32)}`,
    parents,
    made: { tool: 'video.assemble', deterministic: true },
    cost_usd: 0,
    rights: { source: null, licence: 'unknown', ai_made: false, people: [], ...rights },
  };
}

describe('fileRights', () => {
  it('reads an assembly from its media sources only, with each licence once and every credit line', () => {
    const archive = record('as_archive', 'video', [], {
      source: 'https://example.org/archive/launch',
      licence: 'CC-BY-4.0',
      author: 'Example Author',
      attribution: '"Launch" by Example Author, CC BY 4.0',
    });
    const music = record('as_music', 'audio', [], {
      source: 'https://example.org/music/loop',
      licence: 'CC0 AND CC-BY-4.0',
      author: 'Example Composer',
      attribution: '"Loop" by Example Composer, CC BY 4.0',
    });
    const editList = record('as_edit', 'text', [], { source: 'edit list', licence: 'own' });
    const cut = record('as_cut', 'video', ['as_archive'], { licence: 'CC-BY-4.0' });
    const assembly = record('as_assembly', 'video', ['as_edit', 'as_cut', 'as_music'], {
      licence: 'own AND CC-BY-4.0 AND CC0 AND CC-BY-4.0',
    });
    const records = new Map(
      [archive, music, editList, cut, assembly].map((entry) => [entry.id, entry]),
    );

    expect(fileRights(assembly, records)).toEqual({
      source: 'https://example.org/archive/launch; https://example.org/music/loop',
      licence: 'CC-BY-4.0 AND CC0',
      ai_made: false,
      people: [],
      author: 'Example Author, Example Composer',
      attribution: '"Launch" by Example Author, CC BY 4.0; "Loop" by Example Composer, CC BY 4.0',
    });
  });

  it('keeps the rights of its own record for a data file that leads to no media', () => {
    const script = record('as_script', 'text', [], {
      source: 'https://example.org/script',
      licence: 'CC-BY-4.0',
      attribution: 'Script by Example Writer, CC BY 4.0',
    });

    expect(fileRights(script, new Map([[script.id, script]]))).toEqual(script.rights);
  });
});
