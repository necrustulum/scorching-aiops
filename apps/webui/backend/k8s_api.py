"""
Kubernetes API integration - полная версия с Property Inspector support
"""

import logging
import os
from typing import Any, Dict, List, Optional

import yaml
from fastapi import APIRouter, HTTPException
from kubernetes import client, config
from kubernetes.client.rest import ApiException
from pydantic import BaseModel

logger = logging.getLogger(__name__)
router = APIRouter()

# Load K8s config
try:
    if os.getenv("KUBERNETES_SERVICE_HOST"):
        config.load_incluster_config()
        logger.info("Loaded in-cluster Kubernetes config")
    else:
        config.load_kube_config()
        logger.info("Loaded local Kubernetes config")
except Exception as e:
    logger.warning(f"Failed to load K8s config: {e}")


class NamespaceCreate(BaseModel):
    name: str
    labels: Dict[str, str] = {"managed-by": "aiops-platform"}


class ResourceApply(BaseModel):
    yaml: str
    namespace: str = "default"


class ResourceUpdate(BaseModel):
    kind: str
    namespace: str
    name: str
    spec: Dict[str, Any]


@router.get("/api/k8s/namespaces")
async def list_namespaces():
    """List all namespaces"""
    try:
        v1 = client.CoreV1Api()
        namespaces = v1.list_namespace()

        return {
            "namespaces": sorted([ns.metadata.name for ns in namespaces.items]),
            "count": len(namespaces.items),
        }
    except ApiException as e:
        logger.error(f"K8s API error: {e}")
        raise HTTPException(status_code=500, detail=f"Kubernetes API error: {e.reason}")


@router.post("/api/k8s/namespaces")
async def create_namespace(data: NamespaceCreate):
    """Create new namespace"""
    try:
        v1 = client.CoreV1Api()

        # Check if exists
        try:
            v1.read_namespace(name=data.name)
            raise HTTPException(
                status_code=409, detail=f"Namespace '{data.name}' already exists"
            )
        except ApiException as e:
            if e.status != 404:
                raise

        # Create
        namespace = client.V1Namespace(
            metadata=client.V1ObjectMeta(name=data.name, labels=data.labels)
        )

        v1.create_namespace(namespace)
        logger.info(f"Created namespace: {data.name}")

        return {"status": "created", "namespace": data.name}

    except ApiException as e:
        logger.error(f"Failed to create namespace: {e}")
        raise HTTPException(status_code=500, detail=f"Kubernetes API error: {e.reason}")


@router.delete("/api/k8s/namespaces/{namespace}")
async def delete_namespace(namespace: str):
    """Delete namespace (protected namespaces are blocked)"""
    protected = ["default", "kube-system", "kube-public", "kube-node-lease"]

    if namespace in protected:
        raise HTTPException(
            status_code=403, detail=f"Cannot delete protected namespace"
        )

    try:
        v1 = client.CoreV1Api()
        v1.delete_namespace(name=namespace)
        logger.warning(f"Deleted namespace: {namespace}")
        return {"status": "deleted", "namespace": namespace}
    except ApiException as e:
        raise HTTPException(status_code=500, detail=f"Kubernetes API error: {e.reason}")


@router.get("/api/k8s/resources/{kind}/{namespace}")
async def list_resources(kind: str, namespace: str):
    """List resources by kind in namespace"""
    try:
        api_map = {
            "pod": (client.CoreV1Api(), "list_namespaced_pod"),
            "deployment": (client.AppsV1Api(), "list_namespaced_deployment"),
            "service": (client.CoreV1Api(), "list_namespaced_service"),
            "configmap": (client.CoreV1Api(), "list_namespaced_config_map"),
            "secret": (client.CoreV1Api(), "list_namespaced_secret"),
        }

        if kind.lower() not in api_map:
            raise HTTPException(status_code=400, detail=f"Unsupported kind: {kind}")

        api_client, method_name = api_map[kind.lower()]
        method = getattr(api_client, method_name)

        resources = method(namespace=namespace)

        items = []
        for item in resources.items:
            items.append(
                {
                    "name": item.metadata.name,
                    "namespace": item.metadata.namespace,
                    "created": (
                        item.metadata.creation_timestamp.isoformat()
                        if item.metadata.creation_timestamp
                        else None
                    ),
                    "labels": item.metadata.labels or {},
                }
            )

        return {"kind": kind, "namespace": namespace, "items": items}

    except ApiException as e:
        raise HTTPException(status_code=500, detail=f"Kubernetes API error: {e.reason}")


@router.get("/api/k8s/resources/{kind}/{namespace}/{name}")
async def get_resource(kind: str, namespace: str, name: str):
    """Get specific resource with full YAML"""
    try:
        api_map = {
            "pod": (client.CoreV1Api(), "read_namespaced_pod"),
            "deployment": (client.AppsV1Api(), "read_namespaced_deployment"),
            "service": (client.CoreV1Api(), "read_namespaced_service"),
            "configmap": (client.CoreV1Api(), "read_namespaced_config_map"),
        }

        if kind.lower() not in api_map:
            raise HTTPException(status_code=400, detail=f"Unsupported kind: {kind}")

        api_client, method_name = api_map[kind.lower()]
        method = getattr(api_client, method_name)

        resource = method(name=name, namespace=namespace)

        # Convert to dict
        resource_dict = api_client.api_client.sanitize_for_serialization(resource)

        # Clean for editing
        if "metadata" in resource_dict:
            resource_dict["metadata"].pop("managedFields", None)
            resource_dict["metadata"].pop("resourceVersion", None)
            resource_dict["metadata"].pop("uid", None)
            resource_dict["metadata"].pop("selfLink", None)
        resource_dict.pop("status", None)

        # Convert to YAML
        yaml_str = yaml.dump(resource_dict, default_flow_style=False, sort_keys=False)

        return {
            "kind": kind,
            "namespace": namespace,
            "name": name,
            "yaml": yaml_str,
            "data": resource_dict,
        }

    except ApiException as e:
        if e.status == 404:
            raise HTTPException(status_code=404, detail="Resource not found")
        raise HTTPException(status_code=500, detail=f"Kubernetes API error: {e.reason}")


@router.post("/api/k8s/apply")
async def apply_resource(data: ResourceApply):
    """Apply YAML manifest (kubectl apply -f equivalent)"""
    try:
        from kubernetes import utils

        # Parse YAML
        manifest = yaml.safe_load(data.yaml)

        # Apply using dynamic client
        k8s_client = client.ApiClient()
        utils.create_from_dict(k8s_client, manifest, namespace=data.namespace)

        kind = manifest.get("kind", "Unknown")
        name = manifest.get("metadata", {}).get("name", "unknown")

        logger.info(f"Applied resource: {kind}/{name} in {data.namespace}")

        return {
            "status": "applied",
            "kind": kind,
            "name": name,
            "namespace": data.namespace,
        }

    except yaml.YAMLError as e:
        raise HTTPException(status_code=400, detail=f"Invalid YAML: {str(e)}")
    except Exception as e:
        logger.error(f"Failed to apply resource: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.patch("/api/k8s/resources/{kind}/{namespace}/{name}")
async def patch_resource(kind: str, namespace: str, name: str, update: ResourceUpdate):
    """Patch resource spec (для Property Inspector quick edits)"""
    try:
        api_map = {
            "deployment": (client.AppsV1Api(), "patch_namespaced_deployment"),
            "service": (client.CoreV1Api(), "patch_namespaced_service"),
            "configmap": (client.CoreV1Api(), "patch_namespaced_config_map"),
        }

        if kind.lower() not in api_map:
            raise HTTPException(
                status_code=400, detail=f"Patch not supported for kind: {kind}"
            )

        api_client, method_name = api_map[kind.lower()]
        method = getattr(api_client, method_name)

        # Patch using strategic merge
        body = {"spec": update.spec}
        method(name=name, namespace=namespace, body=body)

        logger.info(f"Patched {kind}/{name} in {namespace}")

        return {"status": "patched", "kind": kind, "name": name}

    except ApiException as e:
        raise HTTPException(status_code=500, detail=f"Kubernetes API error: {e.reason}")
