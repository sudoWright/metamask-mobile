import { NetworkClientId } from '@metamask/network-controller';
import {
  GasFeeEstimateLevel,
  GasFeeEstimateType,
  type GasFeeEstimates,
  type TransactionParams,
} from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';
import Engine from '../../core/Engine';
import { store } from '../../store';
import { getGlobalNetworkClientId } from '../networks/global-network';

interface ShouldUseGasFeeTokenParams {
  chainId: Hex;
  from: Hex;
  transactionParamsList: TransactionParams[];
  networkClientId?: NetworkClientId;
}

export async function shouldUseGasFeeToken({
  chainId,
  from,
  transactionParamsList,
  networkClientId,
}: ShouldUseGasFeeTokenParams): Promise<boolean> {
  const balanceHex = getNativeBalanceHex(chainId, from);
  if (!balanceHex) {
    return false;
  }

  const balance = BigInt(balanceHex);
  if (balance === 0n) {
    return true;
  }

  if (transactionParamsList.length === 0) {
    return false;
  }

  // maxFeePerGas is a chain-level signal; we query once from the first tx to avoid redundant calls.
  const maxFeePerGas = await getMaxFeePerGas({
    chainId,
    from,
    transactionParams: transactionParamsList[0],
    networkClientId,
  });

  if (!maxFeePerGas || maxFeePerGas === 0n) {
    return false;
  }

  let totalGasLimit = 0n;

  for (const transactionParams of transactionParamsList) {
    const gasLimit = await getGasLimit({
      from,
      transactionParams,
      networkClientId,
    });

    if (gasLimit === 0n) {
      return false;
    }

    totalGasLimit += gasLimit;
  }

  if (totalGasLimit === 0n) {
    return false;
  }

  return balance < totalGasLimit * maxFeePerGas;
}

function getNativeBalanceHex(chainId: Hex, address: Hex): Hex | undefined {
  const accountsByChainId =
    Engine.context.AccountTrackerController?.state?.accountsByChainId ??
    store.getState().engine?.backgroundState?.AccountTrackerController
      ?.accountsByChainId;

  const normalizedChainId = chainId.toLowerCase() as Hex;
  const account =
    accountsByChainId?.[normalizedChainId]?.[address.toLowerCase()];

  return account?.balance as Hex | undefined;
}

async function getGasLimit({
  from,
  transactionParams,
  networkClientId,
}: {
  from: Hex;
  transactionParams: TransactionParams;
  networkClientId?: NetworkClientId;
}): Promise<bigint> {
  if (transactionParams.gas) {
    return BigInt(transactionParams.gas);
  }

  try {
    const gasEstimate = await Engine.context.TransactionController.estimateGas(
      {
        ...transactionParams,
        from,
      },
      networkClientId ?? getGlobalNetworkClientId(),
    );

    return BigInt(gasEstimate.gas);
  } catch {
    return 0n;
  }
}

async function getMaxFeePerGas({
  chainId,
  from,
  transactionParams,
  networkClientId,
}: {
  chainId: Hex;
  from: Hex;
  transactionParams: TransactionParams;
  networkClientId?: NetworkClientId;
}): Promise<bigint | undefined> {
  try {
    const response = await Engine.context.TransactionController.estimateGasFee({
      transactionParams: {
        ...transactionParams,
        from,
      },
      chainId,
      networkClientId,
    });

    return getMaxFeePerGasFromEstimates(response.estimates);
  } catch {
    return undefined;
  }
}

function getMaxFeePerGasFromEstimates(
  estimates: GasFeeEstimates,
): bigint | undefined {
  if (estimates.type === GasFeeEstimateType.FeeMarket) {
    return BigInt(estimates[GasFeeEstimateLevel.High].maxFeePerGas);
  }

  if (estimates.type === GasFeeEstimateType.Legacy) {
    return BigInt(estimates[GasFeeEstimateLevel.High]);
  }

  if (estimates.type === GasFeeEstimateType.GasPrice) {
    return BigInt(estimates.gasPrice);
  }

  return undefined;
}
