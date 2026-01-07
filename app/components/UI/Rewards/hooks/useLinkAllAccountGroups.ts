import { useCallback, useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { AccountGroupId } from '@metamask/account-api';
import {
  selectBulkLinkState,
  selectBulkLinkIsRunning,
  selectBulkLinkProgress,
  selectBulkLinkTotalGroups,
  selectBulkLinkProcessedGroups,
  selectBulkLinkSuccessfulGroups,
  selectBulkLinkFailedGroups,
  selectBulkLinkCurrentGroupId,
} from '../../../../reducers/rewards/selectors';
import {
  bulkLinkReset,
  BulkLinkFailedGroup,
} from '../../../../reducers/rewards';
import {
  startBulkLink,
  cancelBulkLink,
} from '../../../../store/sagas/rewardsBulkLinkAccountGroups';

export interface UseLinkAllAccountGroupsResult {
  /**
   * Start the bulk link process for all account groups.
   * This runs in the background and survives navigation.
   */
  startBulkLink: () => void;

  /**
   * Cancel the ongoing bulk link process.
   * Already processed groups will remain linked.
   */
  cancelBulkLink: () => void;

  /**
   * Reset the bulk link state to initial values.
   * Call this to clear results after reviewing them.
   */
  resetBulkLink: () => void;

  /**
   * Whether the bulk link process is currently running
   */
  isRunning: boolean;

  /**
   * Progress as a decimal (0 to 1)
   */
  progress: number;

  /**
   * Total number of account groups to process
   */
  totalGroups: number;

  /**
   * Number of account groups processed so far
   */
  processedGroups: number;

  /**
   * IDs of account groups that were successfully linked
   */
  successfulGroups: AccountGroupId[];

  /**
   * Account groups that failed to link with error details
   */
  failedGroups: BulkLinkFailedGroup[];

  /**
   * ID of the account group currently being processed
   */
  currentGroupId: AccountGroupId | null;

  /**
   * Whether the bulk link has completed (either all done or cancelled)
   */
  isCompleted: boolean;

  /**
   * Whether there were any failures during the bulk link
   */
  hasFailures: boolean;

  /**
   * Whether all groups were successfully linked
   */
  isFullySuccessful: boolean;
}

/**
 * Hook for managing bulk linking of all account groups to Rewards.
 *
 * This hook interfaces with a Redux Saga that runs independently of
 * component lifecycle, allowing the bulk link process to continue
 * even when users navigate between screens.
 *
 * Key features:
 * - Survives navigation (process continues in background)
 * - Non-blocking UI (yields between each account group)
 * - Progress tracking via Redux state
 * - Supports cancellation
 * - Per-group error handling
 *
 * @example
 * ```tsx
 * const {
 *   startBulkLink,
 *   cancelBulkLink,
 *   isRunning,
 *   progress,
 *   successfulGroups,
 *   failedGroups,
 * } = useLinkAllAccountGroups();
 *
 * // Start bulk link
 * const handleLinkAll = () => {
 *   startBulkLink();
 * };
 *
 * // Show progress UI
 * if (isRunning) {
 *   return <ProgressBar progress={progress} />;
 * }
 * ```
 */
export const useLinkAllAccountGroups = (): UseLinkAllAccountGroupsResult => {
  const dispatch = useDispatch();

  // Select all relevant state
  const bulkLinkState = useSelector(selectBulkLinkState);
  const isRunning = useSelector(selectBulkLinkIsRunning);
  const progress = useSelector(selectBulkLinkProgress);
  const totalGroups = useSelector(selectBulkLinkTotalGroups);
  const processedGroups = useSelector(selectBulkLinkProcessedGroups);
  const successfulGroups = useSelector(selectBulkLinkSuccessfulGroups);
  const failedGroups = useSelector(selectBulkLinkFailedGroups);
  const currentGroupId = useSelector(selectBulkLinkCurrentGroupId);

  // Computed values
  const isCompleted = useMemo(
    () =>
      !isRunning &&
      bulkLinkState.startedAt !== null &&
      processedGroups === totalGroups,
    [isRunning, bulkLinkState.startedAt, processedGroups, totalGroups],
  );

  const hasFailures = useMemo(
    () => failedGroups.length > 0,
    [failedGroups.length],
  );

  const isFullySuccessful = useMemo(
    () =>
      isCompleted &&
      !hasFailures &&
      successfulGroups.length === totalGroups &&
      totalGroups > 0,
    [isCompleted, hasFailures, successfulGroups.length, totalGroups],
  );

  // Action dispatchers
  const handleStartBulkLink = useCallback(() => {
    if (isRunning) {
      return; // Prevent starting multiple times
    }
    dispatch(startBulkLink());
  }, [dispatch, isRunning]);

  const handleCancelBulkLink = useCallback(() => {
    dispatch(cancelBulkLink());
  }, [dispatch]);

  const handleResetBulkLink = useCallback(() => {
    dispatch(bulkLinkReset());
  }, [dispatch]);

  return {
    startBulkLink: handleStartBulkLink,
    cancelBulkLink: handleCancelBulkLink,
    resetBulkLink: handleResetBulkLink,
    isRunning,
    progress,
    totalGroups,
    processedGroups,
    successfulGroups,
    failedGroups,
    currentGroupId,
    isCompleted,
    hasFailures,
    isFullySuccessful,
  };
};

export default useLinkAllAccountGroups;
