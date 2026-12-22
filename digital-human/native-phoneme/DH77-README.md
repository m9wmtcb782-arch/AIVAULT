# DH-77 — CPU CTC loss and logits gradient

Implements the CTC forward-backward dynamic program over a blank-interleaved target sequence and returns loss plus gradient with respect to input logits. Includes repeated-label skip rules, empty-target handling, shape checks, and a bounded CPU budget.

This is a differentiable loss primitive only. It does not update DH-48 weights, define a complete CTC acoustic architecture, create data, or claim trained-model inference. DH-48 currently has a non-CTC frame MLP output head; connecting it requires a blank-inclusive output dimension and a trainer that applies these gradients through the full network.

Tests are authored for finite outputs, gradient row sums, empty target, repeated-label minimum length, invalid inputs, and compute caps. Execution NOT VERIFIED until run against the exact branch. No real training or singing accuracy is claimed.
