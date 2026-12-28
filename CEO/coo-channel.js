import { assertValidId } from '@virca/contracts';
/**
 * Official CEO–COO Communication
 * Plan 5.03 §10.8
 * Responsibility: Official communication path between CEO and COO.
 *
 * Authority rule (Plan 5.03 §4.1/§7.2): the CEO communicates only with the
 * COO. This channel exposes no Department-facing method; it accepts only the
 * structured CEODirective produced by directive-builder.ts.
 */
export class COOChannel {
    /**
     * Sends a structured CEODirective to the COO through the official channel
     * and returns the typed COO response. Fails closed on malformed input.
     */
    sendDirective(directive, endpoint) {
        if (directive === null || typeof directive !== 'object') {
            throw new TypeError('COOChannel accepts only a structured CEODirective object.');
        }
        // Traceability: the directive must reference a canonical RequestId.
        assertValidId(directive.requestReference, 'req');
        let status;
        try {
            status = endpoint(directive);
        }
        catch {
            status = 'unavailable';
        }
        return Object.freeze({
            requestReference: directive.requestReference,
            status,
        });
    }
    /**
     * Receives a COO report/message back at the CEO. The only upward path is
     * COO → CEO (§4.2); no Department-originated report is accepted here.
     */
    receiveCOOResponse(response) {
        assertValidId(response.requestReference, 'req');
        return Object.freeze({ ...response });
    }
}
//# sourceMappingURL=coo-channel.js.map