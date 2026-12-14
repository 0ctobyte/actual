import {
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
});
