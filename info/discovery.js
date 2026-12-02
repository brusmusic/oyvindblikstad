/* Public, top-level project discovery. No credentials or changes to the repository.
   Existing projects and internal areas are deliberately not separate entries. */
(() => {
  const represented = new Set([
    'info', 'about', 'breathingcycles', 'rehuman', 'peace', 'resonance-atlas',
    'resonance_atlas', 'sonic', 'muli', 'remind'
  ]);
  const excluded = new Set([
    'adaptive-entry', 'bcyc', 'beta', 'breath_state_journey_1.0',
    'resonancelab', 'reworld', 'wavevest', 'tinnitus',
    'assets', 'images', 'audio', 'tools', 'node_modules', 'dist', 'build'
  ]);
  // Top-level folders only: nested pages stay with their parent project.
  const internalName = /(?:^|[-_.])(?:test|tests|beta|lab|labs|laboratory|laboratorier|prototype|prototypes|reports|private|internal|archive)(?:$|[-_.\d])/i;

  function discover(tree, existingPaths) {
    const known = new Set([...represented, ...existingPaths]);
    return [...new Set(tree
      .filter(entry => entry.type === 'blob' && /^[^/.][^/]*\/index\.html$/.test(entry.path))
      .map(entry => entry.path.split('/')[0]))]
      .filter(name => !known.has(name.toLowerCase()) && !excluded.has(name.toLowerCase()) && !internalName.test(name))
      .sort((a, b) => a.localeCompare(b, 'nb'));
  }

  async function update() {
    const list = document.getElementById('discovered-pages');
    const status = document.getElementById('discovery-status');
    const existingPaths = [...document.querySelectorAll('.directory-card a[href]')]
      .map(link => new URL(link.href, document.baseURI))
      .filter(url => url.origin === location.origin)
      .map(url => decodeURIComponent(url.pathname.split('/')[1]).toLowerCase());
    try {
      const response = await fetch('https://api.github.com/repos/brusmusic/oyvindblikstad/git/trees/main?recursive=1', {
        headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('Discovery unavailable');
      const data = await response.json();
      if (!Array.isArray(data.tree) || data.truncated) throw new Error('Incomplete tree');
      const names = discover(data.tree, existingPaths);
      const fragment = document.createDocumentFragment();
      for (const name of names) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = `/${encodeURIComponent(name)}/`;
        link.textContent = name.replace(/[-_]+/g, ' ');
        item.append(link);
        fragment.append(item);
      }
      list.replaceChildren(fragment);
      list.hidden = names.length === 0;
      status.hidden = names.length > 0;
      status.textContent = 'Alle prosjektsidene er samlet i oversikten over.';
    } catch {
      status.textContent = 'Nye sider kunne ikke hentes akkurat nå. Prosjektene over er fortsatt tilgjengelige.';
    }
  }

  update();
})();
