/* cms.inator: what a public page says about itself to search engines, in schema.org's words (JSON-LD). It's data, never run, so the site's strict
   Content Security Policy lets it be. It says only what the page it's on already shows. No file or network access; runs anywhere. */
import { trusted } from '../html.js';

const words = v => (typeof v === 'string' && v.trim() ? v.trim() : undefined), day = at => (at === null || at === undefined ? undefined : new Date(at).toISOString().slice(0, 10));
/** As a script element. "<" and quotation marks in a text are written as escapes, so that no title can end it or look like markup. */
const element = about => trusted(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': about }).replace(/\\.|</g, c => (c === '<' ? '\\u003c' : c === '\\"' ? '\\u0022' : c))}</script>`);

/** @param {{ origin: string, name: string, tagline?: string }} o */
export function describer({ origin, name, tagline, lists = { articles: ['/articles/', 'Articles'], people: ['/people/', 'People'] } }) {
  const at = path => new URL(path, origin).href, site = { '@type': 'WebSite', '@id': at('/#site'), url: at('/'), name: String(name), description: words(tagline) }, inSite = { '@id': at('/#site') };
  const trail = steps => ({ '@type': 'BreadcrumbList', itemListElement: steps.map(([path, label], i) => ({ '@type': 'ListItem', position: i + 1, name: label, item: at(path) })) });
  return {
    front: () => element([{ ...site, potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: at('/search/') + '?q={words}' }, 'query-input': 'required name=words' } }]),
    /** `authors`: as its byline has them, { name, address? }. `tags`: the names it shows. `series`: { title, address, part }. */
    article: ({ title, excerpt, address, image, at: when, authors, tags, series = [] }) => element([{
      '@type': 'Article', '@id': at(address) + '#article', url: at(address), mainEntityOfPage: at(address), headline: title, description: words(excerpt), image: image ? [at(image)] : undefined, datePublished: day(when),
      author: authors.length ? authors.map(p => ({ '@type': 'Person', name: p.name, url: p.address && at(p.address) })) : undefined, publisher: { '@type': 'Organization', name: String(name), url: at('/') }, keywords: tags.length ? tags : undefined,
      isPartOf: [inSite, ...series.map(s => ({ '@type': 'CreativeWorkSeries', name: s.title, url: at(s.address) }))], position: series.length === 1 ? series[0].part : undefined,
    }, site, trail([['/', String(name)], lists.articles, [address, title]])]),
    person: ({ title, address, role, excerpt }) => element([{ '@type': 'ProfilePage', url: at(address), isPartOf: inSite, mainEntity: { '@type': 'Person', '@id': at(address) + '#person', name: title, url: at(address), jobTitle: words(role), description: words(excerpt) } }, site, trail([['/', String(name)], lists.people, [address, title]])]),
  };
}
