import { Component, inject, signal } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import { TrailPackService } from './trail-pack.service';
import { TRAIL_COUNTRIES, TRAIL_FILES_URL, type TrailCountryId } from './trail-packs';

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
  protected readonly FILES_URL = TRAIL_FILES_URL;
  protected readonly states = this.packs.states;
  protected readonly reading = signal(false);
  protected readonly fileFailed = signal(false);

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

  protected async load(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.reading.set(true);
    this.fileFailed.set(false);
    try {
      await this.packs.load(file);
    } catch {
      this.fileFailed.set(true);
    } finally {
      this.reading.set(false);
      // So that the same file can be chosen again.
      input.value = '';
    }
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
