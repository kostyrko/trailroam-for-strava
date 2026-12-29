import type { IControl, Map } from 'maplibre-gl';
import { MaptoolkitLogoControl } from '@maptoolkit/maplibre-gl-logo';

const MAPTOOLKIT_TILES_URL = 'https://tiles.maptoolkit.org/';

/** Marks the map container, so styles.scss can keep the credits expanded on small maps. */
const MAPTOOLKIT_CONTAINER_CLASS = 'maptoolkit-basemap';

function usesMaptoolkit(map: Map): boolean {
  return Object.values(map.getStyle().sources).some(
    (source) => 'url' in source && source.url?.startsWith(MAPTOOLKIT_TILES_URL),
  );
}

/**
 * The official control pins its logo to the map's edge, where the side panel covers it. This moves
 * the logo into MapLibre's control corner, so it stacks above the scale and credits.
 */
class StackedLogoControl implements IControl {
  private readonly logo = new MaptoolkitLogoControl();

  onAdd(map: Map): HTMLElement {
    const fallback = this.logo.onAdd(map);
    const element = map.getContainer().querySelector<HTMLElement>('.maptoolkit-logo-control');
    if (!element) {
      return fallback;
    }
    element.removeAttribute('style');
    element.classList.add('maplibregl-ctrl');
    return element;
  }

  onRemove(): void {
    this.logo.onRemove();
  }
}

/** Shows the logo and credits Maptoolkit requires while its map is on, and removes them after a switch. */
export function keepMaptoolkitBranding(map: Map): void {
  let logo: StackedLogoControl | null = null;

  map.on('style.load', () => {
    const active = usesMaptoolkit(map);
    map.getContainer().classList.toggle(MAPTOOLKIT_CONTAINER_CLASS, active);
    if (active && !logo) {
      logo = new StackedLogoControl();
      map.addControl(logo, 'bottom-right');
    } else if (!active && logo) {
      map.removeControl(logo);
      logo = null;
    }
  });
}
