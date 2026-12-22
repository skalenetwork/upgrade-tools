import {
    Signer,
    TransactionReceipt,
    TransactionReplacedError,
    TransactionResponse,
    isError
} from "ethers";
import chalk from "chalk";


const defaultTimeoutMinutes = 10;
const millisecondsInMinute = 60e3;
const noTimeout = 0;
const pollingInterval = 5e3;
const requiredConfirmations = 1;
const successStatus = 1;

const getTimeoutMinutes = () => {
    const minutes = Number(process.env.TRANSACTION_TIMEOUT_MINUTES || defaultTimeoutMinutes);
    if (!Number.isFinite(minutes) || minutes <= noTimeout) {
        throw new Error("TRANSACTION_TIMEOUT_MINUTES must be a positive number");
    }
    return minutes;
};

export const getTransactionTimeout = () => getTimeoutMinutes() * millisecondsInMinute;

const isSuccessful = (receipt: TransactionReceipt) =>
    receipt.status === successStatus;

const sleep = (milliseconds: number) => new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
});

const logReplacement = (
    transaction: TransactionResponse,
    {reason, replacement}: TransactionReplacedError
) => {
    console.log(chalk.yellow(
        `Transaction ${transaction.hash} with nonce ${transaction.nonce}` +
        ` was replaced by ${replacement.hash} (${reason}).` +
        " If it was not you, the private key may be compromised."
    ));
};

const handleWaitError = (error: unknown, transaction: TransactionResponse) => {
    if (isError(error, "TRANSACTION_REPLACED")) {
        logReplacement(transaction, error);
        // Speeding a transaction up from a wallet changes its hash but not its effect
        if (error.reason === "repriced" && isSuccessful(error.receipt)) {
            return error.receipt;
        }
    }
    if (isError(error, "TIMEOUT")) {
        throw new Error(
            `Transaction ${transaction.hash} with nonce ${transaction.nonce}` +
            ` was not mined in ${getTimeoutMinutes()} minutes. It may be underpriced.` +
            " Speed it up from the wallet and run the script again."
        );
    }
    throw error;
};

export const waitForTransaction = async (transaction: TransactionResponse) => {
    /*
     * If the transaction is replaced (for example, sped up from a wallet),
     * ethers looks for the replacement starting from a given block.
     * Contract deployments don't have this block set, so it is set here
     */
    const currentBlock = await transaction.provider.getBlockNumber();
    const receipt = await transaction.
        replaceableTransaction(currentBlock).
        wait(requiredConfirmations, getTransactionTimeout()).
        catch((error) => handleWaitError(error, transaction));
    if (!receipt) {
        throw new Error(`Failed to get receipt for transaction ${transaction.hash}`);
    }
    return receipt;
};

const getPendingTransactions = async (signer: Signer) => {
    const [
        address,
        nextNonce,
        nextNonceAfterPending
    ] = await Promise.all([
        signer.getAddress(),
        signer.getNonce("latest"),
        signer.getNonce("pending")
    ]);
    return {
        description: `${nextNonceAfterPending - nextNonce} pending transaction(s)` +
            ` from ${address} starting with nonce ${nextNonce}`,
        exist: nextNonceAfterPending > nextNonce
    };
};

const pollPendingTransactions = async (signer: Signer) => {
    const deadline = Date.now() + getTransactionTimeout();
    let pendingTransactions = await getPendingTransactions(signer);
    while (pendingTransactions.exist && Date.now() < deadline) {
        /* eslint-disable no-await-in-loop */
        await sleep(pollingInterval);
        pendingTransactions = await getPendingTransactions(signer);
        /* eslint-enable no-await-in-loop */
    }
    return pendingTransactions;
};

// Reusing the nonce of a pending transaction would replace it
export const waitForPendingTransactions = async (signer: Signer) => {
    const pendingTransactions = await getPendingTransactions(signer);
    if (!pendingTransactions.exist) {
        return;
    }
    console.log(chalk.yellow(
        `Waiting up to ${getTimeoutMinutes()} minutes for` +
        ` ${pendingTransactions.description}.` +
        " Speed them up from the wallet if they are stuck."
    ));
    const remainingTransactions = await pollPendingTransactions(signer);
    if (remainingTransactions.exist) {
        throw new Error(
            `There are still ${remainingTransactions.description}.` +
            " Speed them up or cancel them from the wallet and run the script again."
        );
    }
    console.log(chalk.green(
        `${pendingTransactions.description} are no longer pending.` +
        " The script will proceed."
    ));
};
