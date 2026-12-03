// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { buildCard, renderCards } from '../cards.js';
import { state, setFilteredRoutes, setWeatherData } from '../state.js';

describe('cards rendering, security & accessibility', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="routesGrid"></div>';
    state.fmrPrefs = null;
    state.targetDistance = 40;
    state.selectedDayIdx = 0;
    setWeatherData(null);
    setFilteredRoutes([]);
  });

  it('escapes XSS payloads in route metadata and .stats-bar fields', () => {
    const html = buildCard(
      {
        route_name: 'Test <img src=x onerror=alert(1)>',
        type: 'Road',
        distance_miles: 30,
        ascent_metres: 100,
        estimated_time: '<script>evil()</script>',
        time_with_coffee: '"<b>bad</b>"',
        direction: '<svg>',
        cafe_name: 'Cafe',
        cafe_maps_url: 'javascript:alert(1)',
        garmin_link: 'data:text/html,<script>alert(1)</script>',
        gpx_url: 'vbscript:msgbox(1)',
      },
      0
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).not.toContain('vbscript:');
    expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');
  });

  it('prevents attribute breakout XSS via route.direction in dirBadgeClass', () => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = buildCard(
      {
        route_name: 'Entity XSS',
        type: 'Road',
        distance_miles: 20,
        ascent_metres: 100,
        direction: '"onmouseover="&#97;&#108;&#101;&#114;&#116;(1)',
      },
      0
    );
    const badges = Array.from(wrapper.querySelectorAll('.badges .badge'));
    const dirBadge = badges.find((el) => el.textContent.includes('🧭'));
    expect(dirBadge).toBeDefined();
    expect(dirBadge.hasAttribute('onmouseover')).toBe(false);
    expect(dirBadge.className).toBe('badge');
  });

  it('renders MTB badge with badge-type-mtb class and mountain bike icon', () => {
    const html = buildCard(
      {
        route_name: 'Wimpole MTB',
        type: 'MTB',
        distance_miles: 18,
        ascent_metres: 210,
      },
      0
    );
    expect(html).toContain('badge-type-mtb');
    expect(html).toContain('🚵 MTB');
  });

  it('uses aria-disabled="true" and tabindex="-1" instead of invalid disabled on GPX <a>', () => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = buildCard(
      {
        route_name: 'No GPX Route',
        type: 'Road',
        distance_miles: 25,
        gpx_url: '',
      },
      0
    );
    const gpxLink = wrapper.querySelector('.btn-gpx');
    expect(gpxLink.getAttribute('aria-disabled')).toBe('true');
    expect(gpxLink.getAttribute('tabindex')).toBe('-1');
    expect(gpxLink.hasAttribute('disabled')).toBe(false);
    expect(gpxLink.hasAttribute('href')).toBe(false);

    const compareBtn = wrapper.querySelector('.compare-toggle');
    expect(compareBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('persists FMR score across renderCards() even when weather is unavailable', () => {
    state.fmrPrefs = { distance: 30 };
    setFilteredRoutes([
      {
        route_name: 'Scored Route',
        type: 'Road',
        distance_miles: 30,
        ascent_metres: 100,
        fmrScore: 87,
      },
    ]);
    renderCards();
    const scoreEl = document.querySelector('#route-scored-route .card-match-score .match-num');
    expect(scoreEl).not.toBeNull();
    expect(scoreEl.textContent).toBe('87%');
  });
});
