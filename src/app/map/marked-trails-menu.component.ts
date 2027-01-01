import { Component, inject } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import { TrailPackService } from './trail-pack.service';
import { TRAIL_COUNTRIES, type TrailCountryId } from './trail-packs';

/** Lists the countries with marked trails: download, show or hide, update and remove. */
@Component({
  imports: [IconComponent],
  selector: 'app-marked-trails-menu',
  templateUrl: './marked-trails-menu.component.html',
  styleUrl: './marked-trails-menu.component.scss',
})
export class MarkedTrailsMenuComponent {
  private readonly packs = inject(TrailPackService);
  protected readonly COUNTRIES = TRAIL_COUNTRIES;
  protected readonly states = this.packs.states;

  constructor() {
    void this.packs.loadIndex();
  }

  protected select(country: TrailCountryId): void {
    const { version, shown } = this.states()[country];
    if (version) this.packs.setShown(country, !shown);
    else void this.packs.download(country);
  }

  protected download(country: TrailCountryId): void {
    void this.packs.download(country);
  }

  protected remove(country: TrailCountryId): void {
    void this.packs.remove(country);
  }

  protected size(country: TrailCountryId): string {
    const bytes = this.packs.index()?.[country]?.bytes;
    return bytes ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : '';
  }

  protected hasUpdate(country: TrailCountryId): boolean {
    const { version } = this.states()[country];
    const latest = this.packs.index()?.[country]?.version;
    return version !== null && latest !== undefined && latest > version;
  }
}
