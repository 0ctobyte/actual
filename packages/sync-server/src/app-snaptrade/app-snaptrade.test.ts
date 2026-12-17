import {
  dropRepeatedTransactions,
  formatLocalDate,
  getPayeeName,
  normalizeTransaction,
  signRequest,
} from './app-snaptrade';

describe('signRequest', () => {
  it('matches the signature the SnapTrade SDK produces', () => {
    // Expected value computed with the snaptrade-typescript-sdk signing code.
    expect(
      signRequest(
        'abc/def+ghi KEY',
        '/accounts/all',
        'clientId=TEST-ID&timestamp=1700000000',
      ),
    ).toBe('4xjaW6faePXO0/QoFd7oZRdDMq5jI8a/6XNlEVCx9rA=');
  });
});

describe('getPayeeName', () => {
  it('strips the activity prefix from card transactions', () => {
    expect(
      getPayeeName(
        'CREDIT_CARD PURCHASE: Real Cdn Superstore #1',
        'CREDIT_CARD',
      ),
    ).toBe('Real Cdn Superstore #1');
    expect(
      getPayeeName('CREDIT_CARD REFUND: Ikea Coquitlam', 'CREDIT_CARD'),
    ).toBe('Ikea Coquitlam');
  });

  it('drops the amount from plain deposits and withdrawals', () => {
    expect(getPayeeName('Deposit of $3856.97', 'CONTRIBUTION')).toBe('Deposit');
    expect(getPayeeName('Withdrawal of $675.43', 'WITHDRAWAL')).toBe(
      'Withdrawal',
    );
  });

  it('turns bare type codes into readable words', () => {
    expect(
      getPayeeName('INTERNAL_CASH_TRANSFER_OUT', 'INTERNAL_CASH_TRANSFER_OUT'),
    ).toBe('Internal cash transfer out');
    expect(getPayeeName('', 'PROMOTION')).toBe('Promotion');
  });
});

describe('normalizeTransaction', () => {
  it('maps a SnapTrade transaction to a bank sync transaction', () => {
    const trans = normalizeTransaction(
      {
        transaction_id: 'ws-activity-1',
        type: 'CREDIT_CARD',
        date: '2026-12-11T19:33:49Z',
        description: 'CREDIT_CARD PURCHASE: Dairy Queen #26985',
        amount: '-10.9',
        priced_in: { kind: 'cash', code: 'CAD' },
      },
      'USD',
    );

    expect(trans).toMatchObject({
      booked: true,
      date: formatLocalDate(new Date('2026-12-11T19:33:49Z')),
      payeeName: 'Dairy Queen #26985',
      notes: 'CREDIT_CARD PURCHASE: Dairy Queen #26985',
      transactionId: 'ws-activity-1',
      transactionAmount: { amount: -10.9, currency: 'CAD' },
    });
  });

  it.each(['SPEND', 'CREDIT_CARD_PAYMENT'])(
    'makes a positive %s amount an outflow',
    type => {
      const trans = normalizeTransaction(
        {
          transaction_id: 'ws-activity-2',
          type,
          date: '2026-12-16T01:24:23Z',
          description: type,
          amount: '1433.62',
        },
        'CAD',
      );

      expect(trans.transactionAmount.amount).toBe(-1433.62);
    },
  );

  it('keeps the sign of other positive amounts', () => {
    const trans = normalizeTransaction(
      {
        transaction_id: 'ws-activity-3',
        type: 'P2P_PAYMENT',
        date: '2026-11-13T17:49:33Z',
        description: 'P2P_PAYMENT',
        amount: '1091.34',
      },
      'CAD',
    );

    expect(trans.transactionAmount.amount).toBe(1091.34);
  });
});

describe('dropRepeatedTransactions', () => {
  const purchase = {
    type: 'CREDIT_CARD',
    date: '2026-12-15T19:14:16Z',
    description: 'CREDIT_CARD PURCHASE: Shoppers Drug Mart #22',
    amount: '-7.97',
  };

  it('keeps one of two rows that differ only in their id', () => {
    const kept = dropRepeatedTransactions([
      { ...purchase, transaction_id: 'ws-activity-b' },
      { ...purchase, transaction_id: 'ws-activity-a' },
    ]);

    expect(kept.map(trans => trans.transaction_id)).toEqual(['ws-activity-a']);
  });

  it('keeps rows that differ in time or amount', () => {
    const kept = dropRepeatedTransactions([
      { ...purchase, transaction_id: 'ws-activity-a' },
      {
        ...purchase,
        transaction_id: 'ws-activity-b',
        date: '2026-12-15T19:14:17Z',
      },
      { ...purchase, transaction_id: 'ws-activity-c', amount: '-8.97' },
    ]);

    expect(kept).toHaveLength(3);
  });
});
