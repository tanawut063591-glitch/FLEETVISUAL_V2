import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, RouterOutlet } from '@angular/router';
import { App } from './app';
import { ThemeModeService } from './shared/services/theme-mode.service';

describe('App', () => {
  let theme: jasmine.SpyObj<ThemeModeService>;

  beforeEach(async () => {
    theme = jasmine.createSpyObj<ThemeModeService>('ThemeModeService', ['init']);
    theme.init.and.returnValue('light');
    await TestBed.configureTestingModule({
      declarations: [App],
      imports: [RouterOutlet],
      providers: [
        provideRouter([]),
        provideZonelessChangeDetection(),
        { provide: ThemeModeService, useValue: theme },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should render the router outlet and initialize the theme', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('router-outlet')).not.toBeNull();
    expect(theme.init).toHaveBeenCalledTimes(1);
  });
});
