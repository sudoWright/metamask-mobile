import Engine from '../../core/Engine';
import { shouldUseGasFeeToken } from './gas-fee-token';
import {
  GasFeeEstimateLevel,
  GasFeeEstimateType,
  type TransactionParams,
} from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';

jest.mock('../../core/Engine');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ENGINE_MOCK = Engine as jest.MockedClass<any>;

const CHAIN_ID = '0x1' as Hex;
const FROM = '0x1234567890123456789012345678901234567890' as Hex;

const feeMarketEstimates = {
  type: GasFeeEstimateType.FeeMarket,
  [GasFeeEstimateLevel.Low]: {
    maxFeePerGas: '0x10',
    maxPriorityFeePerGas: '0x1',
  },
  [GasFeeEstimateLevel.Medium]: {
    maxFeePerGas: '0x10',
    maxPriorityFeePerGas: '0x1',
  },
  [GasFeeEstimateLevel.High]: {
    maxFeePerGas: '0x10',
    maxPriorityFeePerGas: '0x1',
  },
};

describe('shouldUseGasFeeToken', () => {
  beforeEach(() => {
    ENGINE_MOCK.context = {
      TransactionController: {
        estimateGasFee: jest.fn(),
        estimateGas: jest.fn(),
      },
      AccountTrackerController: {
        state: {
          accountsByChainId: {},
        },
      },
    };
  });

  it('returns false when native balance is missing', async () => {
    const result = await shouldUseGasFeeToken({
      chainId: CHAIN_ID,
      from: FROM,
      transactionParamsList: [
        {
          from: FROM,
          gas: '0x5208',
        },
      ],
    });

    expect(result).toBe(false);
    expect(
      ENGINE_MOCK.context.TransactionController.estimateGasFee,
    ).not.toHaveBeenCalled();
  });

  it('returns true when native balance is zero', async () => {
    ENGINE_MOCK.context.AccountTrackerController.state.accountsByChainId = {
      [CHAIN_ID]: {
        [FROM.toLowerCase()]: {
          balance: '0x0',
        },
      },
    };

    const result = await shouldUseGasFeeToken({
      chainId: CHAIN_ID,
      from: FROM,
      transactionParamsList: [
        {
          from: FROM,
          gas: '0x5208',
        },
      ],
    });

    expect(result).toBe(true);
    expect(
      ENGINE_MOCK.context.TransactionController.estimateGasFee,
    ).not.toHaveBeenCalled();
  });

  it('handles uppercase chain IDs when reading native balance', async () => {
    const uppercaseChainId = '0xA4B1' as Hex;

    ENGINE_MOCK.context.AccountTrackerController.state.accountsByChainId = {
      '0xa4b1': {
        [FROM.toLowerCase()]: {
          balance: '0x0',
        },
      },
    };

    const result = await shouldUseGasFeeToken({
      chainId: uppercaseChainId,
      from: FROM,
      transactionParamsList: [
        {
          from: FROM,
          gas: '0x5208',
        },
      ],
    });

    expect(result).toBe(true);
    expect(
      ENGINE_MOCK.context.TransactionController.estimateGasFee,
    ).not.toHaveBeenCalled();
  });

  it('returns false when transaction list is empty', async () => {
    ENGINE_MOCK.context.AccountTrackerController.state.accountsByChainId = {
      [CHAIN_ID]: {
        [FROM.toLowerCase()]: {
          balance: '0x1',
        },
      },
    };

    const result = await shouldUseGasFeeToken({
      chainId: CHAIN_ID,
      from: FROM,
      transactionParamsList: [],
    });

    expect(result).toBe(false);
  });

  it('returns true when balance is below estimated gas cost', async () => {
    ENGINE_MOCK.context.AccountTrackerController.state.accountsByChainId = {
      [CHAIN_ID]: {
        [FROM.toLowerCase()]: {
          balance: '0x100',
        },
      },
    };

    ENGINE_MOCK.context.TransactionController.estimateGasFee.mockResolvedValue({
      estimates: feeMarketEstimates,
    });

    const result = await shouldUseGasFeeToken({
      chainId: CHAIN_ID,
      from: FROM,
      transactionParamsList: [
        {
          from: FROM,
          gas: '0x5208',
        },
      ],
    });

    expect(result).toBe(true);
  });

  it('returns false when balance covers estimated gas cost', async () => {
    ENGINE_MOCK.context.AccountTrackerController.state.accountsByChainId = {
      [CHAIN_ID]: {
        [FROM.toLowerCase()]: {
          balance: '0x1000000',
        },
      },
    };

    ENGINE_MOCK.context.TransactionController.estimateGasFee.mockResolvedValue({
      estimates: feeMarketEstimates,
    });

    const result = await shouldUseGasFeeToken({
      chainId: CHAIN_ID,
      from: FROM,
      transactionParamsList: [
        {
          from: FROM,
          gas: '0x5208',
        },
      ],
    });

    expect(result).toBe(false);
  });

  it('returns false when gas fee estimate fails', async () => {
    ENGINE_MOCK.context.AccountTrackerController.state.accountsByChainId = {
      [CHAIN_ID]: {
        [FROM.toLowerCase()]: {
          balance: '0x100',
        },
      },
    };

    ENGINE_MOCK.context.TransactionController.estimateGasFee.mockRejectedValue(
      new Error('fail'),
    );

    const result = await shouldUseGasFeeToken({
      chainId: CHAIN_ID,
      from: FROM,
      transactionParamsList: [
        {
          from: FROM,
          gas: '0x5208',
        },
      ],
    });

    expect(result).toBe(false);
  });

  it('returns false when gas estimation fails for a tx without gas', async () => {
    ENGINE_MOCK.context.AccountTrackerController.state.accountsByChainId = {
      [CHAIN_ID]: {
        [FROM.toLowerCase()]: {
          balance: '0x100',
        },
      },
    };

    ENGINE_MOCK.context.TransactionController.estimateGasFee.mockResolvedValue({
      estimates: feeMarketEstimates,
    });
    ENGINE_MOCK.context.TransactionController.estimateGas.mockRejectedValue(
      new Error('fail'),
    );

    const result = await shouldUseGasFeeToken({
      chainId: CHAIN_ID,
      from: FROM,
      transactionParamsList: [
        {
          from: FROM,
        } as TransactionParams,
      ],
    });

    expect(result).toBe(false);
  });
});
