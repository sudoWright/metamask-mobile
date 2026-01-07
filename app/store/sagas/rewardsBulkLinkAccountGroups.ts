/**
 * Redux Saga for handling bulk linking of all account groups to Rewards.
 *
 * This saga runs independently of component lifecycle, allowing the bulk link
 * process to continue even when users navigate between screens.
 *
 * Key features:
 * - Survives navigation (runs at saga level, not component level)
 * - Yields to UI between each account group (prevents freezing)
 * - Tracks progress in Redux state for UI updates
 * - Supports cancellation
 * - Handles errors per-group (continues processing even if some groups fail)
 */
import {
  take,
  put,
  call,
  select,
  fork,
  cancelled,
  race,
} from 'redux-saga/effects';
import { InteractionManager } from 'react-native';
import { AccountGroupId } from '@metamask/account-api';
import { InternalAccount } from '@metamask/keyring-internal-api';
import Engine from '../../core/Engine';
import Logger from '../../util/Logger';
import {
  bulkLinkStarted,
  bulkLinkProgress,
  bulkLinkGroupSuccess,
  bulkLinkGroupFailed,
  bulkLinkCompleted,
  bulkLinkCancelled,
} from '../../reducers/rewards';
import { selectAccountGroups } from '../../selectors/multichainAccounts/accountTreeController';
import { selectInternalAccountsByGroupId } from '../../selectors/multichainAccounts/accounts';
import { AccountGroupObject } from '@metamask/account-tree-controller';
import { OptInStatusDto } from '../../core/Engine/controllers/rewards-controller/types';

// Action types for saga control
export const BULK_LINK_START = 'rewards/bulkLink/START';
export const BULK_LINK_CANCEL = 'rewards/bulkLink/CANCEL';

/**
 * Action creator to start bulk link
 */
export const startBulkLink = () => ({
  type: BULK_LINK_START,
});

/**
 * Action creator to cancel bulk link
 */
export const cancelBulkLink = () => ({
  type: BULK_LINK_CANCEL,
});

/**
 * Yields control back to the UI thread to prevent freezing.
 * This allows React Native to process pending animations, gestures, and renders.
 */
function waitForInteractions(): Promise<void> {
  return new Promise((resolve) => {
    InteractionManager.runAfterInteractions(() => resolve());
  });
}

/**
 * Pre-computed data for an account group
 */
interface AccountGroupProcessingData {
  groupId: AccountGroupId;
  supportedAccounts: InternalAccount[];
  accountsToLink: InternalAccount[];
}

/**
 * Filter accounts to only those supported for opt-in
 */
function getSupportedAccounts(accounts: InternalAccount[]): InternalAccount[] {
  return accounts.filter((account) => {
    try {
      return Engine.controllerMessenger.call(
        'RewardsController:isOptInSupported',
        account,
      );
    } catch {
      return false;
    }
  });
}

/**
 * Main bulk link worker saga.
 * OPTIMIZATION: Makes a SINGLE call to linkAccountsToSubscriptionCandidate
 */
function* bulkLinkWorker(): Generator {
  try {
    // Get all account groups
    const accountGroups = (yield select(
      selectAccountGroups,
    )) as readonly AccountGroupObject[];
    const getAccountsByGroupId = (yield select(
      selectInternalAccountsByGroupId,
    )) as (groupId: AccountGroupId) => InternalAccount[];

    // Filter to groups that have accounts
    const groupsToProcess = accountGroups.filter((group) => {
      const accounts = getAccountsByGroupId(group.id);
      return accounts?.length > 0;
    });

    if (groupsToProcess.length === 0) {
      Logger.log('Bulk link: No account groups to process');
      return;
    }

    const startTime = Date.now();
    Logger.log(
      `Bulk link: Starting process for ${groupsToProcess.length} account groups at ${new Date(startTime).toISOString()}`,
    );

    // Initialize progress state
    yield put(bulkLinkStarted({ totalGroups: groupsToProcess.length }));

    // Step 1: Collect all supported accounts from all groups
    const groupAccountsMap = new Map<
      AccountGroupId,
      { accounts: InternalAccount[]; supportedAccounts: InternalAccount[] }
    >();
    const allSupportedAccounts: InternalAccount[] = [];

    for (const group of groupsToProcess) {
      const accounts = getAccountsByGroupId(group.id) || [];
      const supportedAccounts = getSupportedAccounts(accounts);
      groupAccountsMap.set(group.id, { accounts, supportedAccounts });
      allSupportedAccounts.push(...supportedAccounts);
    }

    // Step 2: Make ONE batched getOptInStatus call for all addresses
    const allAddresses = allSupportedAccounts.map((account) => account.address);
    const optInStatusMap = new Map<string, boolean>();

    if (allAddresses.length > 0) {
      Logger.log(
        `Bulk link: Fetching opt-in status for ${allAddresses.length} addresses`,
      );

      const optInResponse = (yield call(
        [Engine.controllerMessenger, Engine.controllerMessenger.call],
        'RewardsController:getOptInStatus',
        { addresses: allAddresses },
      )) as OptInStatusDto;

      // Build address -> optInStatus map for O(1) lookups
      allAddresses.forEach((address, index) => {
        optInStatusMap.set(address, optInResponse.ois[index] === true);
      });

      Logger.log(
        `Bulk link: Opt-in status fetched - ${optInResponse.ois.filter(Boolean).length} already opted in, ${optInResponse.ois.filter((v) => !v).length} need linking`,
      );
    }

    // Step 3: Build processing data and collect ALL accounts to link
    const processingDataList: AccountGroupProcessingData[] = [];
    const allAccountsToLink: InternalAccount[] = [];

    for (const group of groupsToProcess) {
      const groupData = groupAccountsMap.get(group.id);
      if (!groupData) continue;

      const { supportedAccounts } = groupData;
      const accountsToLink = supportedAccounts.filter(
        (account) => !optInStatusMap.get(account.address),
      );

      processingDataList.push({
        groupId: group.id,
        supportedAccounts,
        accountsToLink,
      });

      allAccountsToLink.push(...accountsToLink);
    }

    // Yield to UI before the heavy operation
    yield call(waitForInteractions);

    // Step 4: Make ONE batched call to link ALL accounts (single cache invalidation)
    let linkResults: { account: InternalAccount; success: boolean }[] = [];
    const linkResultsByAddress = new Map<string, boolean>();

    if (allAccountsToLink.length > 0) {
      Logger.log(
        `Bulk link: Linking ${allAccountsToLink.length} accounts in single batch call`,
      );

      linkResults = (yield call(
        [Engine.controllerMessenger, Engine.controllerMessenger.call],
        'RewardsController:linkAccountsToSubscriptionCandidate',
        allAccountsToLink,
      )) as { account: InternalAccount; success: boolean }[];

      // Build address -> success map for O(1) lookups
      linkResults.forEach((result) => {
        linkResultsByAddress.set(result.account.address, result.success);
      });

      const successfulLinks = linkResults.filter((r) => r.success).length;
      const failedLinks = linkResults.filter((r) => !r.success).length;
      Logger.log(
        `Bulk link: Batch link completed - ${successfulLinks} succeeded, ${failedLinks} failed`,
      );
    } else {
      Logger.log('Bulk link: No accounts need linking (all already opted in)');
    }

    // Yield to UI after the heavy operation
    yield call(waitForInteractions);

    // Step 5: Map results back to groups for tracking/reporting
    let successCount = 0;
    let failedCount = 0;

    for (let i = 0; i < processingDataList.length; i++) {
      const processingData = processingDataList[i];

      // Update progress
      yield put(
        bulkLinkProgress({
          currentGroupId: processingData.groupId,
          processedGroups: i + 1,
        }),
      );

      // Determine group success based on its accounts' link results
      const { supportedAccounts, accountsToLink } = processingData;

      // Group with no supported accounts = failure
      if (supportedAccounts.length === 0) {
        failedCount++;
        yield put(
          bulkLinkGroupFailed({
            groupId: processingData.groupId,
            error: 'No supported accounts in group',
          }),
        );
        continue;
      }

      // Group with all accounts already linked = success
      if (accountsToLink.length === 0) {
        successCount++;
        yield put(bulkLinkGroupSuccess({ groupId: processingData.groupId }));
        continue;
      }

      // Check if all accounts in this group were successfully linked
      const groupLinkFailures = accountsToLink.filter(
        (account) => linkResultsByAddress.get(account.address) === false,
      );

      if (groupLinkFailures.length > 0) {
        failedCount++;
        yield put(
          bulkLinkGroupFailed({
            groupId: processingData.groupId,
            error: `${groupLinkFailures.length} of ${accountsToLink.length} accounts failed to link`,
          }),
        );
      } else {
        successCount++;
        yield put(bulkLinkGroupSuccess({ groupId: processingData.groupId }));
      }

      // Small yield to keep UI responsive during result processing
      if (i % 20 === 0 && i > 0) {
        yield call(waitForInteractions);
      }
    }

    const endTime = Date.now();
    const elapsedMs = endTime - startTime;
    const elapsedSec = (elapsedMs / 1000).toFixed(2);
    Logger.log(
      `Bulk link: Process completed at ${new Date(endTime).toISOString()} - Total time: ${elapsedSec}s (${elapsedMs}ms)`,
    );
    Logger.log(
      `Bulk link: Results - ${successCount} groups succeeded, ${failedCount} groups failed, ${processingDataList.length} total`,
    );
    yield put(bulkLinkCompleted());
  } catch (error) {
    Logger.error(error as Error, { message: 'Bulk link saga error' });
    yield put(bulkLinkCompleted());
  } finally {
    // Handle cancellation
    if (yield cancelled()) {
      Logger.log('Bulk link: Process was cancelled');
      yield put(bulkLinkCancelled());
    }
  }
}

/**
 * Watcher saga that listens for bulk link start actions.
 * Supports cancellation via BULK_LINK_CANCEL action.
 */
export function* watchBulkLink(): Generator {
  while (true) {
    // Wait for start action
    yield take(BULK_LINK_START);

    // Race between the worker completing and a cancel action
    yield race({
      task: call(bulkLinkWorker),
      cancel: take(BULK_LINK_CANCEL),
    });
  }
}

/**
 * Root saga for rewards bulk link.
 * Fork this from the main rootSaga to enable bulk link functionality.
 */
export function* rewardsBulkLinkSaga(): Generator {
  yield fork(watchBulkLink);
}

export default rewardsBulkLinkSaga;
