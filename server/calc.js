/**
 * Pure, deterministic cost allocation & settlement engine for Badminton Fund.
 * All monetary amounts are integers in VND (zero floating-point leakage).
 *
 * Rounding: Largest Remainder Method (Hamilton method) so that
 * SUM(allocated_amounts) === total_expense_amount ALWAYS.
 */

export function allocateByWeights(totalAmount, weightedEntries) {
  const amount = Math.round(totalAmount);
  if (amount === 0 || weightedEntries.length === 0) {
    return [];
  }

  const active = weightedEntries.filter((e) => e.weight > 0);
  if (active.length === 0) {
    return [];
  }

  const totalWeight = active.reduce((sum, e) => sum + e.weight, 0);
  if (totalWeight <= 0) return [];

  const exact = active.map((e, idx) => {
    const raw = (amount * e.weight) / totalWeight;
    const base = Math.floor(raw);
    return {
      memberId: e.memberId,
      weight: e.weight,
      base,
      remainder: raw - base,
      idx,
      label: e.label || '',
    };
  });

  const baseSum = exact.reduce((sum, e) => sum + e.base, 0);
  let left = amount - baseSum;

  // Sort deterministically: highest fractional remainder first, then memberId asc
  const order = [...exact].sort((a, b) => {
    if (Math.abs(b.remainder - a.remainder) > 1e-12) return b.remainder - a.remainder;
    if (a.memberId !== b.memberId) return a.memberId - b.memberId;
    return a.idx - b.idx;
  });

  for (let i = 0; i < left; i++) {
    order[i % order.length].base += 1;
  }

  return exact
    .sort((a, b) => a.idx - b.idx)
    .map((e) => ({
      memberId: e.memberId,
      weight: e.weight,
      amount: e.base,
      label: e.label,
    }));
}

/**
 * Compute full session settlement preview (or snapshot for settling).
 *
 * @param {object} input
 * @param {object} input.session - { id, shuttle_male_x2, ... }
 * @param {Array}  input.members - [{ id, name, gender }]
 * @param {Array}  input.courtAttendance - [{ member_id, present, guest_male_count, guest_female_count, guest_unspecified_count, guest_note }]
 * @param {Array}  input.foodAttendance  - [{ member_id, present, guest_count, guest_note }]
 * @param {Array}  input.expenses        - [{ id, category, title, amount, payer_type, payer_member_id, allocation_rule, allocation_config_json }]
 * @param {Array}  input.drinkItems      - [{ id, expense_id, member_id, drink_name, quantity, unit_price, amount }]
 */
export function calculateSessionSettlement({
  session,
  members,
  courtAttendance,
  foodAttendance,
  expenses,
  drinkItems,
}) {
  const memberMap = new Map(members.map((m) => [m.id, m]));
  const maleX2 = Boolean(session.shuttle_male_x2);

  const errors = [];
  const warnings = [];

  // Normalize court attendance (present = 1)
  const courtRows = courtAttendance
    .filter((r) => r.present)
    .map((r) => {
      const m = memberMap.get(r.member_id);
      if (!m) return null;
      const gMale = Math.max(0, Number(r.guest_male_count || 0));
      const gFemale = Math.max(0, Number(r.guest_female_count || 0));
      const gUnspec = Math.max(0, Number(r.guest_unspecified_count || 0));
      const headCount = 1 + gMale + gFemale + gUnspec;
      const shuttleWeight = maleX2
        ? (m.gender === 'MALE' ? 2 : 1) + gMale * 2 + gFemale * 1 + gUnspec * 1
        : headCount;
      return {
        memberId: m.id,
        name: m.name,
        gender: m.gender,
        guestMale: gMale,
        guestFemale: gFemale,
        guestUnspecified: gUnspec,
        guestTotal: gMale + gFemale + gUnspec,
        guestNote: r.guest_note || '',
        headCount,
        shuttleWeight,
      };
    })
    .filter(Boolean);

  // Normalize food attendance (independent from court attendance!)
  const foodRows = foodAttendance
    .filter((r) => r.present)
    .map((r) => {
      const m = memberMap.get(r.member_id);
      if (!m) return null;
      const gCount = Math.max(0, Number(r.guest_count || 0));
      return {
        memberId: m.id,
        name: m.name,
        guestCount: gCount,
        guestNote: r.guest_note || '',
        headCount: 1 + gCount,
      };
    })
    .filter(Boolean);

  const totalPlayers = courtRows.reduce((s, r) => s + r.headCount, 0);
  const totalCourtGuests = courtRows.reduce((s, r) => s + r.guestTotal, 0);
  const totalUnspecifiedGuests = courtRows.reduce((s, r) => s + r.guestUnspecified, 0);
  const totalShuttleWeights = courtRows.reduce((s, r) => s + r.shuttleWeight, 0);
  const totalDiners = foodRows.reduce((s, r) => s + r.headCount, 0);

  // All members involved in session (court, food, drink, payer, custom target)
  const involvedIds = new Set();
  for (const r of courtRows) involvedIds.add(r.memberId);
  for (const r of foodRows) involvedIds.add(r.memberId);
  for (const d of drinkItems) involvedIds.add(d.member_id);
  for (const e of expenses) {
    if (e.payer_type === 'MEMBER' && e.payer_member_id) involvedIds.add(e.payer_member_id);
  }

  // Rule validation: Nam x2 requires all guests on court to have gender specified
  if (maleX2 && totalUnspecifiedGuests > 0) {
    errors.push(
      `Đang bật chế độ Nam x2 tiền cầu nhưng còn ${totalUnspecifiedGuests} khách vãng lai chưa phân loại giới tính (Nam/Nữ). Vui lòng cập nhật trước khi chốt.`
    );
  }

  const linesMap = new Map();
  const ensureLine = (memberId) => {
    if (!linesMap.has(memberId)) {
      const m = memberMap.get(memberId);
      const court = courtRows.find((r) => r.memberId === memberId);
      const food = foodRows.find((r) => r.memberId === memberId);
      linesMap.set(memberId, {
        memberId,
        name: m ? m.name : `TV #${memberId}`,
        gender: m ? m.gender : 'MALE',
        avatarColor: m?.avatar_color || '#2563eb',
        courtPresent: Boolean(court),
        courtHeadCount: court ? court.headCount : 0,
        courtGuestMale: court ? court.guestMale : 0,
        courtGuestFemale: court ? court.guestFemale : 0,
        courtGuestUnspecified: court ? court.guestUnspecified : 0,
        courtGuestNote: court ? court.guestNote : '',
        shuttleWeight: court ? court.shuttleWeight : 0,
        foodPresent: Boolean(food),
        foodHeadCount: food ? food.headCount : 0,
        foodGuestCount: food ? food.guestCount : 0,
        foodGuestNote: food ? food.guestNote : '',
        courtShare: 0,
        shuttleShare: 0,
        foodShare: 0,
        drinkShare: 0,
        otherShare: 0,
        totalCharge: 0,
        advanceAmount: 0,
        netDelta: 0, // advanceAmount - totalCharge (+ fund owes member, - member owes fund)
        drinks: [],
        otherDetails: [],
      });
    }
    return linesMap.get(memberId);
  };

  for (const id of involvedIds) ensureLine(id);

  // Totals by category
  const totals = {
    court: 0,
    shuttle: 0,
    food: 0,
    drink: 0,
    other: 0,
    totalExpense: 0,
    totalPaidByFund: 0,
    totalAdvancedByMembers: 0,
    totalAllocatedToMembers: 0,
    totalFundAbsorbed: 0,
    drinkItemsTotal: 0,
  };

  const expenseBreakdowns = [];

  for (const exp of expenses) {
    const expAmount = Math.round(Number(exp.amount || 0));
    totals.totalExpense += expAmount;

    if (exp.category === 'COURT') totals.court += expAmount;
    else if (exp.category === 'SHUTTLE') totals.shuttle += expAmount;
    else if (exp.category === 'FOOD') totals.food += expAmount;
    else if (exp.category === 'DRINK') totals.drink += expAmount;
    else totals.other += expAmount;

    if (exp.payer_type === 'MEMBER' && exp.payer_member_id) {
      totals.totalAdvancedByMembers += expAmount;
      const payerLine = ensureLine(exp.payer_member_id);
      payerLine.advanceAmount += expAmount;
    } else {
      totals.totalPaidByFund += expAmount;
    }

    let config = {};
    try {
      config = typeof exp.allocation_config_json === 'string'
        ? JSON.parse(exp.allocation_config_json || '{}')
        : (exp.allocation_config_json || {});
    } catch {
      config = {};
    }

    let rule = exp.allocation_rule;
    if (exp.category === 'COURT') rule = 'EQUAL_PLAYERS';
    if (exp.category === 'SHUTTLE') rule = 'SHUTTLE_RULE';
    if (exp.category === 'FOOD') rule = 'EQUAL_FOOD';
    if (exp.category === 'DRINK') rule = 'DRINK_BY_ITEM';

    let allocations = [];
    let fundAbsorbed = 0;

    if (expAmount === 0) {
      expenseBreakdowns.push({ expenseId: exp.id, title: exp.title, category: exp.category, rule, amount: 0, allocations: [], fundAbsorbed: 0 });
      continue;
    }

    if (rule === 'EQUAL_PLAYERS') {
      if (totalPlayers === 0) {
        errors.push(`Khoản "${exp.title}" (${expAmount.toLocaleString('vi-VN')}₫) chưa có người đánh cầu để chia.`);
      } else {
        allocations = allocateByWeights(
          expAmount,
          courtRows.map((r) => ({ memberId: r.memberId, weight: r.headCount }))
        );
        for (const a of allocations) {
          const l = ensureLine(a.memberId);
          if (exp.category === 'OTHER') {
            l.otherShare += a.amount;
            l.otherDetails.push({ title: exp.title, amount: a.amount });
          } else {
            l.courtShare += a.amount;
          }
        }
      }
    } else if (rule === 'SHUTTLE_RULE') {
      if (totalShuttleWeights === 0) {
        errors.push(`Khoản "${exp.title}" (${expAmount.toLocaleString('vi-VN')}₫) chưa có người đánh cầu để chia tiền cầu.`);
      } else {
        allocations = allocateByWeights(
          expAmount,
          courtRows.map((r) => ({ memberId: r.memberId, weight: r.shuttleWeight }))
        );
        for (const a of allocations) {
          ensureLine(a.memberId).shuttleShare += a.amount;
        }
      }
    } else if (rule === 'EQUAL_FOOD') {
      if (totalDiners === 0) {
        errors.push(`Khoản ăn "${exp.title}" (${expAmount.toLocaleString('vi-VN')}₫) chưa có ai trong danh sách ăn uống.`);
      } else {
        allocations = allocateByWeights(
          expAmount,
          foodRows.map((r) => ({ memberId: r.memberId, weight: r.headCount }))
        );
        for (const a of allocations) {
          const l = ensureLine(a.memberId);
          if (exp.category === 'OTHER') {
            l.otherShare += a.amount;
            l.otherDetails.push({ title: exp.title, amount: a.amount });
          } else {
            l.foodShare += a.amount;
          }
        }
      }
    } else if (rule === 'DRINK_BY_ITEM') {
      // Allocated strictly via drinkItems linked to this expense (or unlinked if single drink expense)
      const items = drinkItems.filter((d) => d.expense_id === exp.id);
      const itemsSum = items.reduce((s, d) => s + Math.round(Number(d.amount || 0)), 0);
      if (itemsSum !== expAmount) {
        errors.push(
          `Khoản nước "${exp.title}" có tổng chi ${expAmount.toLocaleString('vi-VN')}₫ nhưng tổng chai đã ghi cho thành viên là ${itemsSum.toLocaleString('vi-VN')}₫ (chênh ${(expAmount - itemsSum).toLocaleString('vi-VN')}₫).`
        );
      }
      const perMember = new Map();
      for (const item of items) {
        const lineAmt = Math.round(Number(item.amount || 0));
        perMember.set(item.member_id, (perMember.get(item.member_id) || 0) + lineAmt);
        const l = ensureLine(item.member_id);
        l.drinkShare += lineAmt;
        l.drinks.push({
          drinkName: item.drink_name,
          quantity: item.quantity,
          unitPrice: item.unit_price,
          amount: lineAmt,
        });
      }
      allocations = Array.from(perMember.entries()).map(([memberId, amount]) => ({ memberId, weight: 1, amount }));
    } else if (rule === 'EQUAL_ALL_ATTENDED') {
      const attendedIds = Array.from(new Set([...courtRows.map((r) => r.memberId), ...foodRows.map((r) => r.memberId)]));
      if (attendedIds.length === 0) {
        errors.push(`Khoản "${exp.title}" chưa có thành viên nào tham gia để chia.`);
      } else {
        allocations = allocateByWeights(
          expAmount,
          attendedIds.map((id) => ({ memberId: id, weight: 1 }))
        );
        for (const a of allocations) {
          const l = ensureLine(a.memberId);
          l.otherShare += a.amount;
          l.otherDetails.push({ title: exp.title, amount: a.amount });
        }
      }
    } else if (rule === 'EQUAL_CUSTOM') {
      const targetIds = Array.isArray(config.member_ids)
        ? [...new Set(config.member_ids.map(Number).filter((id) => memberMap.has(id)))]
        : [];
      if (targetIds.length === 0) {
        errors.push(`Khoản "${exp.title}" chọn chia theo danh sách riêng nhưng chưa chọn thành viên nào.`);
      } else {
        allocations = allocateByWeights(
          expAmount,
          targetIds.map((id) => ({ memberId: id, weight: 1 }))
        );
        for (const a of allocations) {
          const l = ensureLine(a.memberId);
          l.otherShare += a.amount;
          l.otherDetails.push({ title: exp.title, amount: a.amount });
        }
      }
    } else if (rule === 'SPECIFIC_MEMBER') {
      const targetId = Number(config.member_id);
      if (!targetId || !memberMap.has(targetId)) {
        errors.push(`Khoản "${exp.title}" chưa chọn thành viên chịu chi phí.`);
      } else {
        allocations = [{ memberId: targetId, weight: 1, amount: expAmount }];
        const l = ensureLine(targetId);
        l.otherShare += expAmount;
        l.otherDetails.push({ title: exp.title, amount: expAmount });
      }
    } else if (rule === 'FUND_ABSORBED') {
      fundAbsorbed = expAmount;
      totals.totalFundAbsorbed += expAmount;
    }

    // Handle OTHER category accidentally using EQUAL_PLAYERS/EQUAL_FOOD
    if (exp.category === 'OTHER' && (rule === 'EQUAL_PLAYERS' || rule === 'EQUAL_FOOD')) {
      // wait: in the branches above they added to courtShare/foodShare; only keep clean semantic mapping
    }

    expenseBreakdowns.push({
      expenseId: exp.id,
      title: exp.title,
      category: exp.category,
      rule,
      amount: expAmount,
      payerType: exp.payer_type,
      payerMemberId: exp.payer_member_id,
      allocations,
      fundAbsorbed,
    });
  }

  // Track unlinked drink items as warning
  const linkedExpenseIds = new Set(expenses.filter((e) => e.category === 'DRINK').map((e) => e.id));
  const orphanDrinks = drinkItems.filter((d) => !d.expense_id || !linkedExpenseIds.has(d.expense_id));
  if (orphanDrinks.length > 0) {
    const sum = orphanDrinks.reduce((s, d) => s + d.amount, 0);
    warnings.push(`Có ${orphanDrinks.length} mục nước uống (${sum.toLocaleString('vi-VN')}₫) chưa gắn vào khoản chi nước.`);
  }
  totals.drinkItemsTotal = drinkItems.reduce((s, d) => s + Math.round(Number(d.amount || 0)), 0);

  // Finalize lines
  const lines = Array.from(linesMap.values())
    .map((l) => {
      l.totalCharge = l.courtShare + l.shuttleShare + l.foodShare + l.drinkShare + l.otherShare;
      l.netDelta = l.advanceAmount - l.totalCharge;
      return l;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));

  totals.totalAllocatedToMembers = lines.reduce((s, l) => s + l.totalCharge, 0);

  // Double-check rounding invariant
  const expectedAllocated = totals.totalExpense - totals.totalFundAbsorbed;
  if (errors.length === 0 && totals.totalAllocatedToMembers !== expectedAllocated) {
    warnings.push(
      `Kiểm tra phân bổ: tổng chi trừ quỹ chịu là ${expectedAllocated.toLocaleString('vi-VN')}₫, tổng phân bổ thành viên là ${totals.totalAllocatedToMembers.toLocaleString('vi-VN')}₫.`
    );
  }

  return {
    sessionId: session.id,
    shuttleMaleX2: maleX2,
    counts: {
      courtMembers: courtRows.length,
      totalPlayers,
      totalCourtGuests,
      totalUnspecifiedGuests,
      totalShuttleWeights,
      foodMembers: foodRows.length,
      totalDiners,
    },
    totals,
    lines,
    expenseBreakdowns,
    errors,
    warnings,
    canSettle: errors.length === 0 && (expenses.length > 0 || involvedIds.size > 0),
  };
}
