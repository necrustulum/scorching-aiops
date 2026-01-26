/*
Copyright 2026 The AIOps Operator Authors.
Licensed under the Apache License, Version 2.0 (the "License");
*/

package v1alpha1

import (
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// SelfHealingPolicySpec defines the desired state of SelfHealingPolicy
type SelfHealingPolicySpec struct {
	// Selector identifies which pods this policy applies to
	// +required
	Selector metav1.LabelSelector `json:"selector"`

	// Triggers define what events should activate healing
	// +required
	// +kubebuilder:validation:MinItems=1
	Triggers []Trigger `json:"triggers"`

	// Actions define what healing steps to take
	// +required
	// +kubebuilder:validation:MinItems=1
	Actions []Action `json:"actions"`

	// Safety defines guardrails for healing actions
	// +optional
	Safety *SafetyConfig `json:"safety,omitempty"`

	// Schedule allows time-based activation (cron format)
	// +optional
	Schedule string `json:"schedule,omitempty"`
}

// Trigger defines an event that activates healing
type Trigger struct {
	// Type of trigger: eBPF, Metric, Log, K8sEvent
	// +required
	// +kubebuilder:validation:Enum=eBPF;Metric;Log;K8sEvent
	Type string `json:"type"`

	// Pattern to match (regex for logs, event name for eBPF)
	// +required
	Pattern string `json:"pattern"`

	// Threshold for metric triggers (string representation, e.g., "95.0")
	// +optional
	// +kubebuilder:validation:Pattern=`^[0-9]+(\.[0-9]+)?$`
	Threshold *string `json:"threshold,omitempty"`

	// Duration before triggering (e.g., "5m" means sustain for 5 minutes)
	// +optional
	Duration string `json:"duration,omitempty"`
}

// Action defines a healing action
type Action struct {
	// Type of action: Restart, Scale, Rollback, Patch, Exec
	// +required
	// +kubebuilder:validation:Enum=Restart;Scale;Rollback;Patch;Exec;CreateTicket
	Type string `json:"type"`

	// Target resource (pod name, deployment name, etc.)
	// +optional
	Target string `json:"target,omitempty"`

	// Parameters specific to action type
	// +optional
	Parameters map[string]string `json:"parameters,omitempty"`

	// MaxRetries before giving up
	// +optional
	// +kubebuilder:validation:Minimum=1
	// +kubebuilder:validation:Maximum=10
	MaxRetries int `json:"maxRetries,omitempty"`

	// Backoff strategy: linear, exponential
	// +optional
	// +kubebuilder:validation:Enum=linear;exponential
	Backoff string `json:"backoff,omitempty"`
}

// SafetyConfig defines safety guardrails
type SafetyConfig struct {
	// DryRun mode (don't actually execute)
	// +optional
	DryRun bool `json:"dryRun,omitempty"`

	// RequireApproval before executing
	// +optional
	RequireApproval bool `json:"requireApproval,omitempty"`

	// BlastRadius limits impact scope
	// +optional
	// +kubebuilder:validation:Enum=pod;namespace;cluster
	BlastRadius string `json:"blastRadius,omitempty"`

	// MaxConcurrentActions limits parallel executions
	// +optional
	// +kubebuilder:validation:Minimum=1
	MaxConcurrentActions int `json:"maxConcurrentActions,omitempty"`
}

// SelfHealingPolicyStatus defines the observed state
type SelfHealingPolicyStatus struct {
	// Conditions represent the current state
	// +listType=map
	// +listMapKey=type
	// +optional
	Conditions []metav1.Condition `json:"conditions,omitempty"`

	// TotalTriggered counts total activations
	// +optional
	TotalTriggered int64 `json:"totalTriggered,omitempty"`

	// SuccessfulActions counts successful healings
	// +optional
	SuccessfulActions int64 `json:"successfulActions,omitempty"`

	// FailedActions counts failed healings
	// +optional
	FailedActions int64 `json:"failedActions,omitempty"`

	// LastTriggered timestamp of last activation
	// +optional
	LastTriggered *metav1.Time `json:"lastTriggered,omitempty"`
}

// +kubebuilder:object:root=true
// +kubebuilder:subresource:status
// +kubebuilder:resource:shortName=shp
// +kubebuilder:printcolumn:name="Triggers",type=integer,JSONPath=`.status.totalTriggered`
// +kubebuilder:printcolumn:name="Success",type=integer,JSONPath=`.status.successfulActions`
// +kubebuilder:printcolumn:name="Failed",type=integer,JSONPath=`.status.failedActions`
// +kubebuilder:printcolumn:name="Age",type=date,JSONPath=`.metadata.creationTimestamp`

// SelfHealingPolicy is the Schema for the selfhealingpolicies API
type SelfHealingPolicy struct {
	metav1.TypeMeta   `json:",inline"`
	metav1.ObjectMeta `json:"metadata,omitempty"`

	Spec   SelfHealingPolicySpec   `json:"spec,omitempty"`
	Status SelfHealingPolicyStatus `json:"status,omitempty"`
}

// +kubebuilder:object:root=true

// SelfHealingPolicyList contains a list of SelfHealingPolicy
type SelfHealingPolicyList struct {
	metav1.TypeMeta `json:",inline"`
	metav1.ListMeta `json:"metadata,omitempty"`
	Items           []SelfHealingPolicy `json:"items"`
}

func init() {
	SchemeBuilder.Register(&SelfHealingPolicy{}, &SelfHealingPolicyList{})
}
