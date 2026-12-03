export type DatabaseDateValue =
  | number
  | string
  | { seconds: number; nanoseconds?: number }
  | null
  | undefined;

export type UserRequestStatus = 'pending' | 'approved' | 'blocked';

export type AccessScopeLevel =
  | 'center'
  | 'ward'
  | 'union'
  | 'upazila'
  | 'district'
  | 'division'
  | 'all';

export interface AdminUser {
  uid: string;
  email: string;
  createdAt: DatabaseDateValue;
}

export interface PollingCenter {
  id: string;
  division: string;
  district: string;
  upazila: string;
  union: string;
  ward: string;
  centerName?: string;
  votingCenter?: string;
  voterAreaCode?: string;
  totalVoters: number;
  maleCount: number;
  femaleCount: number;
  uploadedByUid: string;
  createdAt: DatabaseDateValue;
  updatedAt: DatabaseDateValue;
}

export interface VoterRecord {
  id: string;
  rtdbPath?: string;
  centerId: string;
  division: string;
  district: string;
  upazila: string;
  union: string;
  ward: string;
  centerName?: string;
  votingCenter?: string;
  voterArea?: string;
  voterAreaCode?: string;
  voterSerial?: string;
  centerIndex?: number;
  serialNo: string;
  serialNumeric: number;
  name: string;
  voterNo: string;
  fatherName: string;
  motherName: string;
  gender: string;
  dateOfBirth: string;
  address: string;
  occupation: string;
  buildingName?: string;
  roomNumber?: string;
  createdAt: DatabaseDateValue;
}

export interface SeatPlanRecord {
  id: string;
  centerId: string;
  voterAreaCode: string;
  ward: string;
  centerName: string;
  buildingName: string;
  roomNumber: string;
  gender: 'পুরুষ' | 'মহিলা';
  startSerial: number;
  endSerial: number;
  updatedCount: number;
  createdByUid: string;
  createdAt: DatabaseDateValue;
  updatedAt: DatabaseDateValue;
}

export interface UserRequest {
  userId: string;
  rtdbRequestKey?: string;
  name: string;
  phone: string;
  division: string;
  district: string;
  upazila: string;
  union: string;
  ward: string;
  centerId?: string;
  centerName?: string;
  accessScope?: AccessScopeLevel;
  paymentNote: string;
  deviceId: string;
  email?: string;
  role?: string;
  electionNameYear?: string;
  postName?: string;
  candidateName?: string;
  symbolName?: string;
  candidatePhotoUrl?: string;
  symbolPhotoUrl?: string;
  printerNameAddress?: string;
  printQuantity?: string;
  printDate?: string;
  topBadgeText?: string;
  redRibbonText?: string;
  campaignSlogan?: string;
  bottomBadgeText?: string;
  footerNote?: string;
  status: UserRequestStatus;
  createdAt: DatabaseDateValue;
  updatedAt: DatabaseDateValue;
}

export type SlipLayoutMode = '8-up' | '6-up' | '4-up' | '2-up' | '1-up';
export type SlipPrintColorMode = 'bw' | 'color';

export interface SlipPrintConfig {
  layout: SlipLayoutMode;
  printColorMode: SlipPrintColorMode;
  electionNameYear: string;
  postName: string;
  candidateName: string;
  symbolName: string;
  candidatePhotoUrl: string;
  symbolPhotoUrl: string;
  topBadgeText: string;
  redRibbonText: string;
  campaignSlogan: string;
  bottomBadgeText: string;
  footerNote: string;
  printerNameAddress: string;
  printQuantity: string;
  printDate: string;
  showFatherMother: boolean;
  showAddress: boolean;
  showCutGuides: boolean;
}

export type PendingUploadStatus = 'pending' | 'approved' | 'rejected';

export interface PdfFileSummary {
  fileName: string;
  gender: string;
  ward: string;
  areaCode: string;
  voterArea: string;
  voterCount: number;
  migratedCount: number;
}

export interface PendingUploadVoterRow {
  votingCenter: string;
  gender: string;
  ward: string;
  voterSerial: string;
  centerIndex: number;
  serialNumeric: number;
  name: string;
  voterNo: string;
  fatherName: string;
  motherName: string;
  dateOfBirth: string;
  address: string;
  occupation: string;
  voterArea: string;
  voterAreaCode: string;
}

export interface PendingUploadRecord {
  id: string;
  status: PendingUploadStatus;
  division: string;
  district: string;
  upazila: string;
  union: string;
  ward: string;
  centerName: string;
  voterAreaCode?: string;
  uploadedByUid: string;
  uploaderName?: string;
  uploaderEmail?: string;
  uploaderPhone?: string;
  totalVoters: number;
  maleCount: number;
  femaleCount: number;
  migratedCount: number;
  duplicateCount: number;
  fileSummaries?: PdfFileSummary[];
  voters: PendingUploadVoterRow[];
  createdAt: DatabaseDateValue;
  updatedAt: DatabaseDateValue;
}

