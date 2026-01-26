/*
Copyright 2026 The AIOps Operator Authors.
*/

package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/log"

	aiopsv1alpha1 "aiops-operator/api/v1alpha1"
)

// SelfHealingPolicyReconciler reconciles a SelfHealingPolicy object
type SelfHealingPolicyReconciler struct {
	client.Client
	Scheme *runtime.Scheme
}

const (
	typeAvailableSelfHealing = "Available"
	typeActiveSelfHealing    = "Active"
)

// +kubebuilder:rbac:groups=aiops.aiops.refact.io,resources=selfhealingpolicies,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=aiops.aiops.refact.io,resources=selfhealingpolicies/status,verbs=get;update;patch
// +kubebuilder:rbac:groups=aiops.aiops.refact.io,resources=selfhealingpolicies/finalizers,verbs=update
// +kubebuilder:rbac:groups=core,resources=pods,verbs=get;list;watch;delete
// +kubebuilder:rbac:groups=core,resources=pods/log,verbs=get
// +kubebuilder:rbac:groups=apps,resources=deployments,verbs=get;list;watch;update;patch
// +kubebuilder:rbac:groups=apps,resources=replicasets,verbs=get;list;watch
// +kubebuilder:rbac:groups=events.k8s.io,resources=events,verbs=create;patch

func (r *SelfHealingPolicyReconciler) Reconcile(ctx context.Context, req ctrl.Request) (ctrl.Result, error) {
	logger := log.FromContext(ctx)

	policy := &aiopsv1alpha1.SelfHealingPolicy{}
	err := r.Get(ctx, req.NamespacedName, policy)
	if err != nil {
		if apierrors.IsNotFound(err) {
			logger.Info("SelfHealingPolicy resource not found. Ignoring since object must be deleted")
			return ctrl.Result{}, nil
		}
		logger.Error(err, "Failed to get SelfHealingPolicy")
		return ctrl.Result{}, err
	}

	if len(policy.Status.Conditions) == 0 {
		meta.SetStatusCondition(&policy.Status.Conditions, metav1.Condition{
			Type:    typeAvailableSelfHealing,
			Status:  metav1.ConditionTrue,
			Reason:  "Reconciling",
			Message: "Starting reconciliation",
		})
		if err = r.Status().Update(ctx, policy); err != nil {
			logger.Error(err, "Failed to update SelfHealingPolicy status")
			return ctrl.Result{}, err
		}
	}

	podList := &corev1.PodList{}
	listOpts := []client.ListOption{
		client.InNamespace(req.Namespace),
		client.MatchingLabels(policy.Spec.Selector.MatchLabels),
	}

	if err = r.List(ctx, podList, listOpts...); err != nil {
		logger.Error(err, "Failed to list pods")
		return ctrl.Result{}, err
	}

	logger.Info("Monitoring pods for healing", "count", len(podList.Items))

	for _, pod := range podList.Items {
		triggered, reason := r.checkTriggers(ctx, &pod, policy.Spec.Triggers)
		
		if triggered {
			logger.Info("Trigger activated", "pod", pod.Name, "reason", reason)
			
			if err := r.executeActions(ctx, &pod, policy); err != nil {
				logger.Error(err, "Failed to execute healing actions", "pod", pod.Name)
				policy.Status.FailedActions++
			} else {
				policy.Status.SuccessfulActions++
			}
			
			policy.Status.TotalTriggered++
			now := metav1.Now()
			policy.Status.LastTriggered = &now
			
			meta.SetStatusCondition(&policy.Status.Conditions, metav1.Condition{
				Type:    typeActiveSelfHealing,
				Status:  metav1.ConditionTrue,
				Reason:  "HealingTriggered",
				Message: fmt.Sprintf("Healing triggered for pod %s: %s", pod.Name, reason),
			})
			
			if err = r.Status().Update(ctx, policy); err != nil {
				logger.Error(err, "Failed to update status after healing")
			}
		}
	}

	return ctrl.Result{RequeueAfter: 30 * time.Second}, nil
}

func (r *SelfHealingPolicyReconciler) checkTriggers(ctx context.Context, pod *corev1.Pod, triggers []aiopsv1alpha1.Trigger) (bool, string) {
	logger := log.FromContext(ctx)
	
	for _, trigger := range triggers {
		switch trigger.Type {
		case "eBPF":
			if events, ok := pod.Annotations["aiops.refact.io/ebpf-events"]; ok {
				var eventList []map[string]interface{}
				if err := json.Unmarshal([]byte(events), &eventList); err == nil {
					for _, event := range eventList {
						if eventType, ok := event["type"].(string); ok && eventType == trigger.Pattern {
							return true, fmt.Sprintf("eBPF event matched: %s", trigger.Pattern)
						}
					}
				}
			}

		case "Metric":
			if metrics, ok := pod.Annotations["aiops.refact.io/metrics"]; ok {
				var metricData map[string]float64
				if err := json.Unmarshal([]byte(metrics), &metricData); err == nil {
					if value, ok := metricData[trigger.Pattern]; ok && trigger.Threshold != nil {
						// Convert string threshold to float64
						thresholdValue, err := strconv.ParseFloat(*trigger.Threshold, 64)
						if err != nil {
							logger.Error(err, "Failed to parse threshold value", 
								"threshold", *trigger.Threshold)
							continue
						}
						
						if value > thresholdValue {
							return true, fmt.Sprintf("Metric %s exceeded threshold: %.2f > %.2f", 
								trigger.Pattern, value, thresholdValue)
						}
					}
				}
			}

		case "K8sEvent":
			// Check pod conditions
			for _, condition := range pod.Status.Conditions {
				if condition.Type == corev1.PodReady && condition.Status == corev1.ConditionFalse {
					if trigger.Pattern == "PodNotReady" {
						return true, fmt.Sprintf("Pod not ready: %s", condition.Reason)
					}
				}
			}

			// Check for OOMKilled
			for _, containerStatus := range pod.Status.ContainerStatuses {
				if containerStatus.State.Terminated != nil {
					if containerStatus.State.Terminated.Reason == "OOMKilled" && trigger.Pattern == "OOMKilled" {
						return true, "Container OOMKilled"
					}
				}
			}
		}
	}

	return false, ""
}

func (r *SelfHealingPolicyReconciler) executeActions(ctx context.Context, pod *corev1.Pod, policy *aiopsv1alpha1.SelfHealingPolicy) error {
	logger := log.FromContext(ctx)

	if policy.Spec.Safety != nil && policy.Spec.Safety.DryRun {
		logger.Info("DRY RUN: Would execute healing actions", "pod", pod.Name)
		return nil
	}

	for _, action := range policy.Spec.Actions {
		switch action.Type {
		case "Restart":
			logger.Info("Executing Restart action", "pod", pod.Name)
			
			if err := r.Delete(ctx, pod); err != nil {
				return fmt.Errorf("failed to delete pod %s: %w", pod.Name, err)
			}
			
			logger.Info("Pod deleted successfully", "pod", pod.Name)

		case "Scale":
			deployment, err := r.getDeploymentForPod(ctx, pod)
			if err != nil {
				return fmt.Errorf("failed to get deployment: %w", err)
			}
			
			logger.Info("Executing Scale action", "deployment", deployment.Name)
			
			currentReplicas := *deployment.Spec.Replicas
			newReplicas := currentReplicas + 1
			
			deployment.Spec.Replicas = &newReplicas
			if err := r.Update(ctx, deployment); err != nil {
				return fmt.Errorf("failed to scale deployment: %w", err)
			}
			
			logger.Info("Deployment scaled", "from", currentReplicas, "to", newReplicas)

		case "Rollback":
			deployment, err := r.getDeploymentForPod(ctx, pod)
			if err != nil {
				return fmt.Errorf("failed to get deployment: %w", err)
			}
			
			logger.Info("Executing Rollback action", "deployment", deployment.Name)
			
			if deployment.Annotations == nil {
				deployment.Annotations = make(map[string]string)
			}
			deployment.Annotations["aiops.refact.io/rollback"] = time.Now().Format(time.RFC3339)
			
			if err := r.Update(ctx, deployment); err != nil {
				return fmt.Errorf("failed to trigger rollback: %w", err)
			}

		case "CreateTicket":
			logger.Info("Executing CreateTicket action", "pod", pod.Name)
			// TODO: Implement ITSM ticket creation
		}
	}

	return nil
}

func (r *SelfHealingPolicyReconciler) getDeploymentForPod(ctx context.Context, pod *corev1.Pod) (*appsv1.Deployment, error) {
	for _, ownerRef := range pod.OwnerReferences {
		if ownerRef.Kind == "ReplicaSet" {
			rs := &appsv1.ReplicaSet{}
			if err := r.Get(ctx, types.NamespacedName{
				Name:      ownerRef.Name,
				Namespace: pod.Namespace,
			}, rs); err != nil {
				return nil, err
			}
			
			for _, rsOwner := range rs.OwnerReferences {
				if rsOwner.Kind == "Deployment" {
					deployment := &appsv1.Deployment{}
					if err := r.Get(ctx, types.NamespacedName{
						Name:      rsOwner.Name,
						Namespace: pod.Namespace,
					}, deployment); err != nil {
						return nil, err
					}
					return deployment, nil
				}
			}
		}
	}
	
	return nil, fmt.Errorf("no deployment found for pod %s", pod.Name)
}

func (r *SelfHealingPolicyReconciler) SetupWithManager(mgr ctrl.Manager) error {
	return ctrl.NewControllerManagedBy(mgr).
		For(&aiopsv1alpha1.SelfHealingPolicy{}).
		Named("selfhealingpolicy").
		Complete(r)
}
