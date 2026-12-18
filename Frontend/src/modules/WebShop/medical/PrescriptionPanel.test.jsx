import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import PrescriptionPanel, { isPrescriptionOrder } from "./PrescriptionPanel"
import { fakeServer, signIn } from "../test/server"

const order = (prescription, over = {}) => ({ _id: "M1", orderStatus: "created", prescriptionOnly: true, prescription: { required: true, imageUrl: "https://cdn.test/rx.jpg", ...prescription }, ...over })

describe("prescription panel", () => {
  it("recognises medicine orders", () => {
    expect(isPrescriptionOrder(order({}))).toBe(true)
    expect(isPrescriptionOrder({ prescription: { required: false } })).toBe(false)
  })

  it("waits for the bill while the pharmacist checks the prescription", () => {
    render(<PrescriptionPanel order={order({ status: "pending_review", bill: { status: "none" } })} />)
    expect(screen.getByText("Pharmacist is checking it")).toBeInTheDocument()
    expect(screen.getByText(/Nothing is charged until you approve it/)).toBeInTheDocument()
  })

  it("approves the bill for cash on delivery", async () => {
    signIn()
    const server = fakeServer({ "POST /qc/orders/M1/prescription-bill/approve": { order: {}, payment: null } })
    const changed = vi.fn()
    render(<PrescriptionPanel order={order({ status: "approved", bill: { status: "submitted", amount: 432, imageUrl: "https://cdn.test/bill.jpg" } })} onChanged={changed} />)
    expect(screen.getByTestId("bill-amount")).toHaveTextContent("₹432")
    await userEvent.click(screen.getByRole("button", { name: "Approve, cash on delivery" }))
    expect(server.find("POST", "/qc/orders/M1/prescription-bill/approve")[0].body).toEqual({ paymentMethod: "cash" })
    expect(changed).toHaveBeenCalled()
  })

  it("declines the bill with a reason", async () => {
    signIn()
    const server = fakeServer({ "POST /qc/orders/M1/prescription-bill/decline": { order: {} } })
    render(<PrescriptionPanel order={order({ status: "approved", bill: { status: "submitted", amount: 432 } })} onChanged={() => {}} />)
    await userEvent.click(screen.getByRole("button", { name: "Decline" }))
    await userEvent.type(screen.getByPlaceholderText("e.g. too expensive"), "Too costly")
    await userEvent.click(screen.getByRole("button", { name: "Decline bill" }))
    expect(server.find("POST", "/qc/orders/M1/prescription-bill/decline")[0].body).toEqual({ reason: "Too costly" })
  })

  it("offers to finish paying a bill approved for online payment", () => {
    render(<PrescriptionPanel order={order({ status: "approved", bill: { status: "approved", amount: 432 } }, { orderStatus: "pending_payment" })} />)
    expect(screen.getByRole("button", { name: "Pay ₹432" })).toBeInTheDocument()
  })

  it("says why a prescription was not accepted", () => {
    render(<PrescriptionPanel order={order({ status: "rejected", rejectionReason: "Prescription is unreadable", bill: { status: "none" } })} />)
    expect(screen.getByText("Not accepted")).toBeInTheDocument()
    expect(screen.getByText("Reason: Prescription is unreadable")).toBeInTheDocument()
  })
})
