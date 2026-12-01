import { TODAY_SUMMARY_SECTIONS, TodaySummarySection, normalizeTodaySummaryConfig } from '../../../shared/models/settings.model';
import { Component, ElementRef, Host, HostListener, ViewChild } from '@angular/core';
import { NATIONALITY_COUNTRIES, countryCodeForNationality } from '../../../shared/utils/country-flag.util';

import { SettingsComponent } from '../settings.component';
import { bindSettingsSectionViewModel } from '../settings-section-view-model.bridge';

@Component({
  selector: 'app-settings-vessels',
  standalone: false,
  templateUrl: './settings-vessels.component.html',
  styleUrls: ['./settings-vessels.shared.scss', './settings-vessels.component.scss'],
})
export class SettingsVesselsComponent {
  readonly todaySummarySections = TODAY_SUMMARY_SECTIONS;
  isTodaySummaryEnabled(id: TodaySummarySection): boolean {
    return this.form?.todaySummary?.[id] !== false;
  }
  setTodaySummaryEnabled(id: TodaySummarySection, enabled: boolean): void {
    this.form.todaySummary = { ...normalizeTodaySummaryConfig(this.form.todaySummary), [id]: enabled };
  }

  declare applyRealtimeMachinery: any;
  declare assignEngineProfile: any;
  declare copyEngineLayoutFromVessel: any;
  declare engineSetupNotice: any;
  declare selectedEngineLayoutSourceId: any;
  declare reusableEngineLayoutSources: any;
  declare assignedEngineCount: any;
  declare cancelRealtimeDetectionPreview: any;
  declare clearRealtimeEngineAssignments: any;
  declare closeDrawer: any;
  declare closeEngineLibrary: any;
  declare closeVesselGroupComposer: any;
  declare createAndSelectVesselGroup: any;
  declare deleteEngineProfile: any;
  declare deleteVessel: any;
  declare drawerOpen: any;
  declare duplicateEngineProfile: any;
  declare editEngineProfile: any;
  declare editingEngineProfileId: any;
  declare editingId: any;
  declare engineAssignmentCategory: any;
  declare engineAssignmentNumber: any;
  declare engineAssignmentStatusIcon: any;
  declare engineAssignmentStatusLabel: any;
  declare engineCategoryOptions: any;
  declare engineFuelOptions: any;
  declare engineLibraryOpen: any;
  declare engineProfileCategoryLabel: any;
  declare engineProfileTypeLabel: any;
  declare engineProfileDisplayName: any;
  declare engineProfileForAssignment: any;
  declare engineProfileForm: any;
  declare engineProfileOptionLabel: any;
  declare engineProfileSaveNotice: any;
  declare engineProfileSaving: any;
  declare engineProfileSearchTerm: any;
  declare engineProfileUsageCount: any;
  declare engineProfiles: any;
  declare engineProfilesError: any;
  declare engineProfilesForAssignment: any;
  declare engineProfilesLoading: any;
  declare engineTelemetryMappingOpen: any;
  declare engineRealtimeMappingFields: any;
  declare engineRealtimeRendererOptions: any;
  declare isRealtimeRendererSupported: any;
  declare engineMaxRows: number;
  declare engineMaxColumns: number;
  declare onEnginePositionChange: SettingsComponent['onEnginePositionChange'];
  declare enginePositionError: SettingsComponent['enginePositionError'];
  declare vesselImagePath: string;
  declare onVesselImagePathChange: SettingsComponent['onVesselImagePathChange'];
  declare removeVesselImage: SettingsComponent['removeVesselImage'];
  declare getEngineTelemetryOverride: any;
  declare getEngineHorizontalSections: any;
  declare isEngineHorizontalSectionEnabled: any;
  declare setEngineHorizontalSectionEnabled: any;
  declare isEngineParameterEnabled: any;
  declare setEngineParameterEnabled: any;
  declare engineParameterLabel: any;
  declare setEngineTelemetryOverride: any;
  declare errorMessage: any;
  declare filteredEngineProfiles: any;
  declare filteredVessels: any;
  declare form: any;
  declare getSettingsVesselImage: any;
  declare onSettingsVesselImageError: any;
  declare goToPage: any;
  declare groupDefinitions: any;
  declare hasRealtimeEngineAssignments: any;
  declare idleCount: any;
  declare isEngineAssignmentExpanded: any;
  declare isRealtimeAssignment: any;
  declare isSavingVessel: any;
  declare loadEngineProfiles: any;
  declare loadVessels: any;
  declare loading: any;
  declare managedGroupCount: any;
  declare manualEngineName: any;
  declare nationalityOptions: any;
  declare nationalityFlagUrl: any;
  declare isListedNationality: any;
  declare nationalityLabel: any;
  declare offlineCount: any;
  declare onEngineAssignmentProfileChange: any;
  declare onEngineAssignmentPositionChange: any;
  declare onImageSelected: any;
  declare onVesselPrefixChanged: any;
  declare onlineCount: any;
  declare openAdd: any;
  declare openEdit: any;
  declare openEngineLibrary: any;
  declare openVesselGroupComposer: any;
  declare page: any;
  declare pageEnd: any;
  declare pageNumbers: any;
  declare pageSize: any;
  declare pageStart: any;
  declare pagedVessels: any;
  declare realtimeDetectionPending: any;
  declare realtimeDetectionSummary: any;
  declare realtimeMachineryNotice: any;
  declare refreshing: any;
  declare removeEngineAssignment: any;
  declare saveEngineProfile: any;
  declare saveNotice: any;
  declare saveVessel: any;
  declare searchTerm: any;
  declare selectedEngineProfileId: any;
  declare startNewEngineProfile: any;
  declare statusLabel: any;
  declare syncRealtimeMachinery: any;
  declare toggleEngineAssignmentEditor: any;
  declare toggleVesselGroup: any;
  declare totalPages: any;
  declare trackByEngineAssignment: any;
  declare trackByEngineProfile: any;
  declare trackByGroupDefinition: any;
  declare trackByVessel: any;
  declare vesselEngineCount: any;
  declare vesselEngineSummary: any;
  declare vesselEngineSource: any;
  declare vesselGroupComposerOpen: any;
  declare vesselGroupCount: any;
  declare getVesselGroups: any;
  declare getVesselGroupDisplayNames: any;
  declare trackByGroupName: any;
  declare vesselGroupIds: any;
  declare vesselGroupInlineNotice: any;
  declare vesselGroupMemberCount: any;
  declare vesselGroupOptions: any;
  declare vesselGroupSaving: any;
  declare vesselGroupSearchTerm: any;
  declare vesselGroupSelected: any;
  declare vesselNewGroupDescription: any;
  declare vesselNewGroupName: any;
  declare vesselStatusFilter: any;
  declare vessels: any;

  /** UI-only menu state belongs to this section, not to the API view-model. */
  readonly aseanNationalityChoices = NATIONALITY_COUNTRIES;
  nationalityMenuOpen = false;

  @ViewChild('nationalityWidget') private nationalityWidget?: ElementRef<HTMLElement>;
  @ViewChild('nationalityTrigger') private nationalityTrigger?: ElementRef<HTMLButtonElement>;
  @ViewChild('nationalityOptionList') private nationalityOptionList?: ElementRef<HTMLElement>;

  isASEANNationality(value: string | null | undefined): boolean {
    return countryCodeForNationality(value) !== null;
  }

  isSelectedNationality(code: string): boolean {
    return countryCodeForNationality(this.form?.nationality) === code;
  }

  toggleNationalityMenu(): void {
    if (this.nationalityMenuOpen) {
      this.nationalityMenuOpen = false;
    } else {
      this.openNationalityMenu();
    }
  }

  openNationalityMenu(focusLast = false): void {
    if (!this.drawerOpen) return;
    this.nationalityMenuOpen = true;
    // Angular renders the list on the next change detection pass.
    setTimeout(() => {
      if (!this.nationalityMenuOpen) return;
      const options = this.getNationalityOptionButtons();
      const selected = options.find((option) => option.getAttribute('aria-selected') === 'true');
      (selected ?? (focusLast ? options[options.length - 1] : options[0]))?.focus();
    }, 0);
  }

  selectNationality(name: string): void {
    // The original saveVessel() pipeline still persists the chosen name.
    if (!this.aseanNationalityChoices.some((country) => country.name === name)) return;
    this.form.nationality = name;
    this.nationalityMenuOpen = false;
    this.nationalityTrigger?.nativeElement.focus();
  }

  /** Clear only the optional nationality field; it is persisted by Save Vessel. */
  clearNationality(): void {
    if (!this.drawerOpen || this.isSavingVessel) return;
    this.form.nationality = '';
    this.nationalityMenuOpen = false;
    this.nationalityTrigger?.nativeElement.focus();
  }

  onNationalityTriggerKeydown(event: KeyboardEvent): void {
    if ((event.key === 'Backspace' || event.key === 'Delete') && this.form?.nationality) {
      event.preventDefault();
      this.clearNationality();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.openNationalityMenu(event.key === 'ArrowUp');
    } else if (event.key === 'Escape') {
      this.nationalityMenuOpen = false;
    }
  }

  onNationalityOptionKeydown(event: KeyboardEvent, index: number): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.nationalityMenuOpen = false;
      this.nationalityTrigger?.nativeElement.focus();
      return;
    }
    if (event.key === 'Tab') {
      this.nationalityMenuOpen = false;
      return;
    }
    const options = this.getNationalityOptionButtons();
    if (!options.length) return;
    let next = index;
    switch (event.key) {
      case 'ArrowDown': next = (index + 1) % options.length; break;
      case 'ArrowUp': next = (index - 1 + options.length) % options.length; break;
      case 'Home': next = 0; break;
      case 'End': next = options.length - 1; break;
      default: return;
    }
    event.preventDefault();
    options[next]?.focus();
  }

  @HostListener('document:click', ['$event'])
  closeNationalityMenuOnOutsideClick(event: MouseEvent): void {
    if (this.nationalityMenuOpen &&
        !this.nationalityWidget?.nativeElement.contains(event.target as Node)) {
      this.nationalityMenuOpen = false;
    }
  }

  private getNationalityOptionButtons(): HTMLButtonElement[] {
    return Array.from(
      this.nationalityOptionList?.nativeElement.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [],
    );
  }

  constructor(@Host() host: SettingsComponent) {
    bindSettingsSectionViewModel(this, host);
  }
}
