import {Submitter} from "./submitter";
import {Transaction} from "ethers";
import {ethers} from "hardhat";
import {waitForTransaction} from "../transactions";


export class EoaSubmitter extends Submitter {
    name = "EOA Submitter";

    async submit (transactions: Transaction[]) {
        const [deployer] = await ethers.getSigners();
        console.log(`Send transaction via ${this.name}`);

        /*
         * TODO: Refactor this section.
         * Now sending transactions sequentially.
         * Previously, concurrent eth_estimateGas calls during initialize()
         * could invoke unavailable functions (pre-upgrade), causing failures.
         */
        for (const tx of transactions) {
            /* eslint-disable no-await-in-loop */
            const receipt = await waitForTransaction(await deployer.sendTransaction({
                data: tx.data,
                to: tx.to,
                value: tx.value
            }));
            console.log(`Sent transaction with hash: ${receipt.hash}`);
        }

        console.log("All transactions sent and confirmed");
    }
}
