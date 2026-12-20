export type Gender = 'MALE' | 'FEMALE';
export type SessionStatus = 'DRAFT' | 'SETTLED';
export type ExpenseCategory = 'COURT' | 'SHUTTLE' | 'FOOD' | 'DRINK' | 'OTHER';
export type PayerType = 'FUND' | 'MEMBER';
export type AllocationRule =
  | 'EQUAL_PLAYERS'
  | 'SHUTTLE_RULE'
  | 'EQUAL_FOOD'
  | 'DRINK_BY_ITEM'
  | 'EQUAL_ALL_ATTENDED'
  | 'EQUAL_CUSTOM'
  | 'SPECIFIC_MEMBER'
  | 'FUND_ABSORBED';

export type LedgerEntryType =
  | 'FUND_CONTRIBUTION'
  | 'MEMBER_REFUND'
  | 'MEMBER_ADVANCE'
  | 'FUND_DIRECT_EXPENSE'
  | 'SESSION_CHARGE'
  | 'FUND_INCOME_OTHER'
  | 'FUND_EXPENSE_OTHER'
  | 'ADJUSTMENT'
  | 'REVERSAL';

export interface AdminUser {
  id: number;
  username: string;
  displayName: string;
}

export interface ClubInfo {
  name?: string;
  subtitle?: string;
  default_location?: string;
  default_start_time?: string;
  default_end_time?: string;
}

export interface DrinkCatalogItem {
  name: string;
  unit_price: number;
}

export interface DefaultsConfig {
  court_price?: number;
  shuttle_price?: number;
  drink_catalog?: DrinkCatalogItem[];
}

export interface BankInfo {
  bank_bin?: string;
  bank_name?: string;
  account_number?: string;
  account_name?: string;
  transfer_prefix?: string;
}

export interface AppSettings {
  club_info: ClubInfo;
  defaults: DefaultsConfig;
  bank_info: BankInfo;
}

export interface Member {
  id: number;
  name: string;
  nickname?: string | null;
  phone?: string | null;
  gender: Gender;
  is_active: number;
  note?: string | null;
  avatar_color: string;
  created_at?: string;
  balance?: number;
  current_balance?: number;
  total_contributed?: number;
  total_advanced?: number;
  total_refunded?: number;
  settledSessionsCount?: number;
}

export interface SessionSummary {
  id: number;
  code: string;
  title: string;
  play_date: string;
  start_time?: string | null;
  end_time?: string | null;
  location?: string | null;
  court_count: number;
  shuttle_male_x2: number;
  status: SessionStatus;
  notes?: string | null;
  settlement_version: number;
  settled_at?: string | null;
  settled_by?: string | null;
  total_expense?: number;
  total_players?: number;
  total_diners?: number;
  member_players?: number;
}

export interface CourtAttendance {
  id?: number;
  session_id?: number;
  member_id: number;
  present: number;
  guest_male_count: number;
  guest_female_count: number;
  guest_unspecified_count: number;
  guest_note?: string | null;
}

export interface FoodAttendance {
  id?: number;
  session_id?: number;
  member_id: number;
  present: number;
  guest_count: number;
  guest_note?: string | null;
}

export interface SessionExpense {
  id: number;
  session_id: number;
  category: ExpenseCategory;
  title: string;
  amount: number;
  payer_type: PayerType;
  payer_member_id?: number | null;
  payer_member_name?: string | null;
  allocation_rule: AllocationRule;
  allocation_config_json: string;
  note?: string | null;
}

export interface DrinkItem {
  id: number;
  session_id: number;
  expense_id?: number | null;
  member_id: number;
  member_name?: string;
  drink_name: string;
  quantity: number;
  unit_price: number;
  amount: number;
  note?: string | null;
  recorded_at: string;
}

export interface SettlementLine {
  memberId: number;
  name: string;
  gender: Gender;
  avatarColor: string;
  courtPresent: boolean;
  courtHeadCount: number;
  courtGuestMale: number;
  courtGuestFemale: number;
  courtGuestUnspecified: number;
  courtGuestNote?: string;
  shuttleWeight: number;
  foodPresent: boolean;
  foodHeadCount: number;
  foodGuestCount: number;
  foodGuestNote?: string;
  courtShare: number;
  shuttleShare: number;
  foodShare: number;
  drinkShare: number;
  otherShare: number;
  totalCharge: number;
  advanceAmount: number;
  netDelta: number;
  drinks: { drinkName: string; quantity: number; unitPrice: number; amount: number }[];
  otherDetails: { title: string; amount: number }[];
}

export interface SettlementPreview {
  sessionId: number;
  shuttleMaleX2: boolean;
  counts: {
    courtMembers: number;
    totalPlayers: number;
    totalCourtGuests: number;
    totalUnspecifiedGuests: number;
    totalShuttleWeights: number;
    foodMembers: number;
    totalDiners: number;
  };
  totals: {
    court: number;
    shuttle: number;
    food: number;
    drink: number;
    other: number;
    totalExpense: number;
    totalPaidByFund: number;
    totalAdvancedByMembers: number;
    totalAllocatedToMembers: number;
    totalFundAbsorbed: number;
    drinkItemsTotal: number;
  };
  lines: SettlementLine[];
  errors: string[];
  warnings: string[];
  canSettle: boolean;
}

export interface SettlementRecord {
  id: number;
  session_id: number;
  version: number;
  is_adjustment: number;
  reason?: string | null;
  created_by: string;
  created_at: string;
  summary: {
    counts?: SettlementPreview['counts'];
    totals?: SettlementPreview['totals'];
    shuttleMaleX2?: boolean;
  };
  lines: Array<{
    member_id: number;
    member_name: string;
    member_gender: Gender;
    avatar_color: string;
    court_share: number;
    shuttle_share: number;
    food_share: number;
    drink_share: number;
    other_share: number;
    total_charge: number;
    advance_amount: number;
    net_delta: number;
    breakdown: SettlementLine;
  }>;
}

export interface LedgerEntry {
  id: number;
  code: string;
  entry_type: LedgerEntryType;
  member_id?: number | null;
  member_name?: string | null;
  session_id?: number | null;
  session_code?: string | null;
  session_title?: string | null;
  amount: number;
  fund_cash_delta: number;
  member_balance_delta: number;
  payment_method: 'CASH' | 'TRANSFER' | 'INTERNAL';
  reference_code?: string | null;
  description: string;
  reversal_of_id?: number | null;
  reversed_by_id?: number | null;
  occurred_at: string;
  created_by?: string;
  created_at: string;
}

export interface SessionDetailData {
  session: SessionSummary;
  members: Member[];
  courtAttendance: CourtAttendance[];
  foodAttendance: FoodAttendance[];
  expenses: SessionExpense[];
  drinkItems: DrinkItem[];
  preview: SettlementPreview;
  settlements: SettlementRecord[];
  ledgerEntries: LedgerEntry[];
  canDelete?: boolean;
  deleteBlockedReason?: string | null;
}

export interface OverviewData {
  clubInfo: ClubInfo;
  bankInfo: BankInfo;
  defaults: DefaultsConfig;
  summary: {
    fundCashBalance: number;
    totalReceivable: number;
    totalPayable: number;
    netFundEquity: number;
    debtorsCount: number;
    creditorsCount: number;
    counts: {
      active_members: number;
      total_sessions: number;
      settled_sessions: number;
      draft_sessions: number;
      ledger_count: number;
    };
  };
  topDebtors: Member[];
  topCreditors: Member[];
  recentSessions: SessionSummary[];
  recentLedger: LedgerEntry[];
}
