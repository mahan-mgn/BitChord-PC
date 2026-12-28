import type { Category, CategoryGroup } from '@/data/music/types';

export interface SoundCloudGenreSpec {
  id: string;
  title: string;
  genreUrn: string;
  kind: 'top' | 'trending';
  color: string;
  searchTerm: string;
}

export interface SoundCloudHomeChip {
  label: string;
  id: string;
}

export const SOUNDCLOUD_HOME_CHIPS: SoundCloudHomeChip[] = [
  { label: 'All', id: 'all' },
  { label: 'Following', id: 'following' },
  { label: 'New & Hot', id: 'trending' },
  { label: 'Electronic', id: 'soundcloud:genres:electronic' },
  { label: 'Hip-Hop & Rap', id: 'soundcloud:genres:hiphoprap' },
  { label: 'Pop', id: 'soundcloud:genres:pop' },
  { label: 'R&B & Soul', id: 'soundcloud:genres:rbsoul' },
  { label: 'House', id: 'soundcloud:genres:house' },
  { label: 'Trap', id: 'soundcloud:genres:trap' },
  { label: 'Ambient', id: 'soundcloud:genres:ambient' },
  { label: 'Indie', id: 'soundcloud:genres:indie' },
  { label: 'Rock', id: 'soundcloud:genres:rock' },
  { label: 'Techno', id: 'soundcloud:genres:techno' },
  { label: 'Drum & Bass', id: 'soundcloud:genres:drumbass' },
  { label: 'Latin', id: 'soundcloud:genres:latin' },
  { label: 'Jazz & Blues', id: 'soundcloud:genres:jazzblues' },
];

export const SOUNDCLOUD_CHART_SPECS: SoundCloudGenreSpec[] = [
  { id: 'chart_top_all', title: 'Top 50 · All Music', genreUrn: 'soundcloud:genres:all-music', kind: 'top', color: '#FF5500', searchTerm: 'top hits' },
  { id: 'chart_trending_all', title: 'New & Hot · All Music', genreUrn: 'soundcloud:genres:all-music', kind: 'trending', color: '#E64A19', searchTerm: 'trending' },
  { id: 'chart_top_electronic', title: 'Top 50 · Electronic', genreUrn: 'soundcloud:genres:electronic', kind: 'top', color: '#00897B', searchTerm: 'electronic' },
  { id: 'chart_top_hiphop', title: 'Top 50 · Hip-Hop & Rap', genreUrn: 'soundcloud:genres:hiphoprap', kind: 'top', color: '#6A1B9A', searchTerm: 'hip hop' },
  { id: 'chart_top_pop', title: 'Top 50 · Pop', genreUrn: 'soundcloud:genres:pop', kind: 'top', color: '#D81B60', searchTerm: 'pop' },
  { id: 'chart_top_rb', title: 'Top 50 · R&B & Soul', genreUrn: 'soundcloud:genres:rbsoul', kind: 'top', color: '#3949AB', searchTerm: 'r&b soul' },
];

export const SOUNDCLOUD_GENRE_SPECS: SoundCloudGenreSpec[] = [
  { id: 'electronic', title: 'Electronic', genreUrn: 'soundcloud:genres:electronic', kind: 'top', color: '#00838F', searchTerm: 'electronic' },
  { id: 'hiphoprap', title: 'Hip-Hop & Rap', genreUrn: 'soundcloud:genres:hiphoprap', kind: 'top', color: '#5E35B1', searchTerm: 'hip-hop rap' },
  { id: 'pop', title: 'Pop', genreUrn: 'soundcloud:genres:pop', kind: 'top', color: '#C2185B', searchTerm: 'pop' },
  { id: 'rbsoul', title: 'R&B & Soul', genreUrn: 'soundcloud:genres:rbsoul', kind: 'top', color: '#283593', searchTerm: 'r&b soul' },
  { id: 'house', title: 'House', genreUrn: 'soundcloud:genres:house', kind: 'top', color: '#EF6C00', searchTerm: 'house' },
  { id: 'deephouse', title: 'Deep House', genreUrn: 'soundcloud:genres:deephouse', kind: 'top', color: '#00695C', searchTerm: 'deep house' },
  { id: 'techno', title: 'Techno', genreUrn: 'soundcloud:genres:techno', kind: 'top', color: '#37474F', searchTerm: 'techno' },
  { id: 'trap', title: 'Trap', genreUrn: 'soundcloud:genres:trap', kind: 'top', color: '#AD1457', searchTerm: 'trap' },
  { id: 'danceedm', title: 'Dance & EDM', genreUrn: 'soundcloud:genres:danceedm', kind: 'top', color: '#0277BD', searchTerm: 'dance edm' },
  { id: 'drumbass', title: 'Drum & Bass', genreUrn: 'soundcloud:genres:drumbass', kind: 'top', color: '#4527A0', searchTerm: 'drum and bass' },
  { id: 'dubstep', title: 'Dubstep', genreUrn: 'soundcloud:genres:dubstep', kind: 'top', color: '#2E7D32', searchTerm: 'dubstep' },
  { id: 'trance', title: 'Trance', genreUrn: 'soundcloud:genres:trance', kind: 'top', color: '#1565C0', searchTerm: 'trance' },
  { id: 'ambient', title: 'Ambient', genreUrn: 'soundcloud:genres:ambient', kind: 'top', color: '#4E342E', searchTerm: 'ambient' },
  { id: 'triphop', title: 'Trip-Hop & Lo-Fi', genreUrn: 'soundcloud:genres:triphop', kind: 'top', color: '#5D4037', searchTerm: 'lofi chill' },
  { id: 'indie', title: 'Indie', genreUrn: 'soundcloud:genres:indie', kind: 'top', color: '#00796B', searchTerm: 'indie' },
  { id: 'rock', title: 'Rock', genreUrn: 'soundcloud:genres:rock', kind: 'top', color: '#B71C1C', searchTerm: 'rock' },
  { id: 'alternativerock', title: 'Alternative', genreUrn: 'soundcloud:genres:alternativerock', kind: 'top', color: '#880E4F', searchTerm: 'alternative rock' },
  { id: 'metal', title: 'Metal', genreUrn: 'soundcloud:genres:metal', kind: 'top', color: '#212121', searchTerm: 'metal' },
  { id: 'latin', title: 'Latin', genreUrn: 'soundcloud:genres:latin', kind: 'top', color: '#D84315', searchTerm: 'latin' },
  { id: 'reggaeton', title: 'Reggaeton', genreUrn: 'soundcloud:genres:reggaeton', kind: 'top', color: '#E65100', searchTerm: 'reggaeton' },
  { id: 'dancehall', title: 'Dancehall', genreUrn: 'soundcloud:genres:dancehall', kind: 'top', color: '#F57F17', searchTerm: 'dancehall' },
  { id: 'reggae', title: 'Reggae', genreUrn: 'soundcloud:genres:reggae', kind: 'top', color: '#558B2F', searchTerm: 'reggae' },
  { id: 'disco', title: 'Disco & Funk', genreUrn: 'soundcloud:genres:disco', kind: 'top', color: '#9C27B0', searchTerm: 'disco funk' },
  { id: 'jazzblues', title: 'Jazz & Blues', genreUrn: 'soundcloud:genres:jazzblues', kind: 'top', color: '#455A64', searchTerm: 'jazz blues' },
  { id: 'folk', title: 'Folk & Singer-Songwriter', genreUrn: 'soundcloud:genres:folk', kind: 'top', color: '#6D4C41', searchTerm: 'acoustic folk' },
  { id: 'country', title: 'Country', genreUrn: 'soundcloud:genres:country', kind: 'top', color: '#8D6E63', searchTerm: 'country' },
  { id: 'classical', title: 'Classical', genreUrn: 'soundcloud:genres:classical', kind: 'top', color: '#546E7A', searchTerm: 'classical' },
  { id: 'piano', title: 'Piano', genreUrn: 'soundcloud:genres:piano', kind: 'top', color: '#3E2723', searchTerm: 'piano' },
  { id: 'soundtrack', title: 'Soundtrack', genreUrn: 'soundcloud:genres:soundtrack', kind: 'top', color: '#1A237E', searchTerm: 'soundtrack' },
  { id: 'world', title: 'World', genreUrn: 'soundcloud:genres:world', kind: 'top', color: '#00897B', searchTerm: 'world music' },
];

const GENRE_BY_ID = new Map<string, SoundCloudGenreSpec>(
  [...SOUNDCLOUD_CHART_SPECS, ...SOUNDCLOUD_GENRE_SPECS].map((g) => [g.id, g]),
);

export function findSoundCloudGenreSpec(id: string): SoundCloudGenreSpec {
  const exact = GENRE_BY_ID.get(id);
  if (exact) return exact;
  const byUrn = [...SOUNDCLOUD_GENRE_SPECS, ...SOUNDCLOUD_CHART_SPECS].find((g) => g.genreUrn === id);
  if (byUrn) return byUrn;
  return {
    id,
    title: id.replace(/^soundcloud:genres:/, '').replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || 'All Music',
    genreUrn: id.startsWith('soundcloud:genres:') ? id : `soundcloud:genres:${id}`,
    kind: 'top',
    color: '#FF5500',
    searchTerm: id,
  };
}

function toCategory(spec: SoundCloudGenreSpec): Category {
  return {
    title: spec.title,
    color: spec.color,
    link: { browseId: `sc:genre:${spec.id}`, params: null },
  };
}

export function soundCloudCategoryGroups(): CategoryGroup[] {
  return [
    {
      title: 'Charts',
      categories: SOUNDCLOUD_CHART_SPECS.map(toCategory),
    },
    {
      title: 'Genres',
      categories: SOUNDCLOUD_GENRE_SPECS.map(toCategory),
    },
  ];
}
